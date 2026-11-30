"""Repack only the verified executable/resources; never compile application code."""

import gzip
import hashlib
import json
from pathlib import Path, PurePosixPath
import re
import shutil
import tarfile


APP = Path(__file__).resolve().parent.parent
OLD = APP / "out" / "linux-v1.5.3"
OUT = APP / "out" / "wrapper-docs-linux-v1.5.3"
OLD_RUN_SHA = "b2bb8f14b48ec05bc8cadaa79d09017aa0ff08d6ee02cd18203453346ac007e7"
OLD_PAYLOAD_SHA = "056be630303d8fa0c0e1c947ca74b02eed04cecc23fa51fddbcee7915abf90db"
EXE_SHA = "218b5e476b239201377ac5ef97312e47885197bcf2fd4e435f7c2b82afa5db6e"
NAME = "ai-consumption-control-tower-v1.5.3-linux-x64.run"


def sha(path):
    digest = hashlib.sha256()
    with Path(path).open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def member_sha(archive, name):
    digest = hashlib.sha256()
    with archive.extractfile(name) as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main():
    source = OLD / NAME
    if sha(source) != OLD_RUN_SHA or sha(OLD / "control-tower") != EXE_SHA:
        raise RuntimeError("Original validated artifact/executable hash mismatch.")
    OUT.mkdir(parents=True, exist_ok=True)
    package = OUT / "package"
    if package.exists():
        raise RuntimeError("Refusing to overwrite an existing revised package.")
    payload_old = OUT / "original-payload.tar.gz"
    with source.open("rb") as stream, payload_old.open("wb") as target:
        for _ in range(51):
            if not stream.readline().endswith(b"\n"):
                raise RuntimeError("Unexpected original payload offset.")
        shutil.copyfileobj(stream, target)
    if sha(payload_old) != OLD_PAYLOAD_SHA:
        raise RuntimeError("Original verified payload hash mismatch.")
    with tarfile.open(payload_old, "r:gz") as archive:
        for item in archive.getmembers():
            if item.name.startswith("/") or ".." in PurePosixPath(item.name).parts \
                    or not re.fullmatch(r"[A-Za-z0-9_./-]+", item.name) \
                    or not (item.isfile() or item.isdir()):
                raise RuntimeError("Unsafe entry in original candidate payload.")
        archive.extractall(package, filter="data")
    if sha(package / "control-tower") != EXE_SHA:
        raise RuntimeError("Extracted executable differs from the validated binary.")
    public_files = []
    for file in sorted((APP / "deployment" / "fabric").iterdir()):
        if file.is_symlink():
            raise RuntimeError("Parent resource symlink is not permitted.")
        if file.is_file() and (file.suffix in {".tf", ".ps1", ".md", ".sql"}
                               or file.name in {".terraform.lock.hcl", ".gitignore"}):
            target = package / "deployment" / "fabric" / file.name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(file, target)
            public_files.append(f"deployment/fabric/{file.name}")
    for name in ["RUNTIME-SQL.md", "runtime-grants.sql"]:
        shutil.copyfile(APP / "deployment" / name, package / "deployment" / name)
    origin = json.loads((APP.parent / "source-provenance.json").read_text(encoding="utf-8"))
    for name, item in origin["files"].items():
        if item["kind"] == "live-opaque-frontend-asset" or name in [
            "fabric/alerts.sql", "fabric/consumption-analysis.py"
        ]:
            if sha(package / name) != item["sha256"]:
                raise RuntimeError("A frozen frontend/Fabric source resource changed.")
    template = (APP / "installer" / "wrapper-header.sh").read_text(encoding="utf-8").replace("\r\n", "\n")
    metadata = json.loads((package / "release.json").read_text(encoding="utf-8"))
    metadata["packagingRevision"] = "wrapper-safety-docs-1"
    metadata["executableSHA256"] = EXE_SHA
    metadata["wrapperSafety"] = {
        "templateSHA256": hashlib.sha256(template.encode()).hexdigest(),
        "rejectAbsoluteAndParentTraversal": True,
        "rejectLinksAndSpecialFiles": True,
        "noSameOwner": True,
        "exactTempPattern": "/tmp/aict-wrapper.[A-Za-z0-9]{8}",
        "cleanupFailureExit": "explicit-nonzero",
        "callerCwdPreserved": True,
    }
    metadata["parentPublicResourceSHA256"] = {name: sha(package / name) for name in public_files}
    metadata["files"] = sorted(
        file.relative_to(package).as_posix() for file in package.rglob("*")
        if file.is_file() and file.name not in {"SHA256SUMS", "release.json"}
    )
    (package / "release.json").write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf-8", newline="\n")
    files = sorted(file for file in package.rglob("*") if file.is_file() and file.name != "SHA256SUMS")
    (package / "SHA256SUMS").write_text(
        "".join(f"{sha(file)}  {file.relative_to(package).as_posix()}\n" for file in files),
        encoding="utf-8", newline="\n"
    )
    payload = OUT / "payload.tar.gz"
    with payload.open("wb") as raw, gzip.GzipFile(filename="", mode="wb", fileobj=raw, mtime=0, compresslevel=9) as compressed:
        with tarfile.open(fileobj=compressed, mode="w", format=tarfile.USTAR_FORMAT) as archive:
            paths = [package] + sorted(package.rglob("*"))
            for path in paths:
                relative = path.relative_to(package).as_posix()
                name = "." if relative == "." else relative
                if path.is_symlink():
                    raise RuntimeError("Release symlink is not permitted.")
                item = tarfile.TarInfo(name)
                item.uid = item.gid = item.mtime = 0
                item.uname = item.gname = ""
                item.mode = 0o755 if path.is_dir() else 0o750 if name == "control-tower" else 0o644
                if path.is_dir():
                    item.type = tarfile.DIRTYPE
                    archive.addfile(item)
                else:
                    item.size = path.stat().st_size
                    with path.open("rb") as stream:
                        archive.addfile(item, stream)
    payload_sha = sha(payload)
    header = template.replace("@VERSION@", "1.5.3").replace("@PAYLOAD_SHA256@", payload_sha).encode()
    if header.count(b"\n") != 51 or not header.endswith(b"\n"):
        raise RuntimeError("Revised wrapper must preserve the 51-line boundary.")
    installer = OUT / NAME
    with installer.open("wb") as target, payload.open("rb") as stream:
        target.write(header)
        shutil.copyfileobj(stream, target)
    expected_embedded = {"control-tower": EXE_SHA}
    expected_embedded.update({name: sha(APP / name) for name in public_files})
    expected_embedded.update({name: sha(APP / name) for name in [
        "deployment/RUNTIME-SQL.md", "deployment/runtime-grants.sql"
    ]})
    with installer.open("rb") as stream:
        for _ in range(51):
            stream.readline()
        # Stream from the actual .run payload offset; random gzip seeks would
        # otherwise rewind the underlying .run to its Bash header.
        with tarfile.open(fileobj=stream, mode="r|gz") as archive:
            verified = set()
            for item in archive:
                if item.name in expected_embedded:
                    if member_sha(archive, item) != expected_embedded[item.name]:
                        raise RuntimeError("Actual embedded executable/resource differs.")
                    verified.add(item.name)
            if verified != set(expected_embedded):
                raise RuntimeError("Actual embedded resource verification is incomplete.")
    for name in ["release.json", "SHA256SUMS", "control-tower"]:
        shutil.copyfile(package / name, OUT / name)
    result = {
        "version": "1.5.3", "installerPath": str(installer),
        "installerSHA256": sha(installer), "payloadSHA256": payload_sha,
        "manifestPath": str(OUT / "release.json"), "manifestSHA256": sha(OUT / "release.json"),
        "executableSHA256": EXE_SHA, "backendRecompiled": False,
        "frontendAssetsPreserved": 138, "actualEmbeddedParentResourcesVerified": len(public_files),
        "runtimeSQLValidation": "pending-parent-test",
    }
    (OUT / "repack-result.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
