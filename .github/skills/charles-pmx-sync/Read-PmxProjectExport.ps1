[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string]$Path
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

function Read-WorksheetColumns($row) {
    $columns = @{}
    foreach ($cell in $row.SelectNodes('*[local-name()="c"]')) {
        $column = $cell.GetAttribute('r') -replace '\d+$', ''
        $value = $cell.SelectSingleNode('*[local-name()="v" or local-name()="is"]')
        if ($null -eq $value) { continue }
        $text = $value.InnerText
        if ($cell.GetAttribute('t') -eq 's') {
            $index = [int]$text
            if ($index -lt 0 -or $index -ge $sharedStrings.Count) {
                throw "Invalid shared string index in cell $($cell.GetAttribute('r'))."
            }
            $text = $sharedStrings[$index]
        }
        $columns[$column] = $text
    }
    $columns
}

function Read-XmlEntry($entry) {
    $reader = [IO.StreamReader]::new($entry.Open())
    try { [xml]$reader.ReadToEnd() } finally { $reader.Dispose() }
}

$file = Get-Item -LiteralPath $Path
$archive = [IO.Compression.ZipFile]::OpenRead($file.FullName)
try {
    $sharedEntry = $archive.GetEntry('xl/sharedStrings.xml')
    $sharedStrings = @()
    if ($sharedEntry) {
        $sharedStrings = @((Read-XmlEntry $sharedEntry).SelectNodes('//*[local-name()="si"]') |
            ForEach-Object { $_.InnerText })
    }

    $required = @('(Do Not Modify) Project', 'Project Title', 'Partner Account', 'Project Objective', 'Project Type', 'Project Status')
    $matchesFound = @(
        foreach ($entry in $archive.Entries) {
            if ($entry.FullName -notmatch '^xl/worksheets/[^/]+\.xml$') { continue }
            $sheet = Read-XmlEntry $entry
            $rows = $sheet.SelectNodes('//*[local-name()="sheetData"]/*[local-name()="row"]')
            if ($rows.Count -eq 0) { continue }
            $headers = Read-WorksheetColumns $rows[0]
            $byName = @{}
            foreach ($key in $headers.Keys) { $byName[$headers[$key]] = $key }
            if (@($required | Where-Object { -not $byName.ContainsKey($_) }).Count -eq 0) {
                @{ Rows = $rows; Columns = $byName }
            }
        }
    )
    if ($matchesFound.Count -ne 1) { throw 'Expected exactly one PMX My Projects worksheet with the official export headers.' }

    $source = $matchesFound[0]
    $seen = @{}
    $projects = @(
        foreach ($row in ($source.Rows | Select-Object -Skip 1)) {
            $cells = Read-WorksheetColumns $row
            $title = $cells[$source.Columns['Project Title']]
            if ($title -notmatch '^FY27\b') { continue }
            $id = [guid]::Empty
            if (-not [guid]::TryParse($cells[$source.Columns['(Do Not Modify) Project']], [ref]$id) -or $id -eq [guid]::Empty) {
                throw "Missing or invalid project ID at worksheet row $($row.GetAttribute('r'))."
            }
            $key = $id.ToString()
            if ($seen.ContainsKey($key)) { throw "Duplicate project ID at worksheet row $($row.GetAttribute('r'))." }
            $seen[$key] = $true
            $status = $cells[$source.Columns['Project Status']]
            $type = $cells[$source.Columns['Project Type']]
            if ([string]::IsNullOrWhiteSpace($status) -or [string]::IsNullOrWhiteSpace($type)) {
                throw "Missing status or project type at worksheet row $($row.GetAttribute('r'))."
            }
            [pscustomobject]@{
                projectId = $key
                title = $title
                partner = $cells[$source.Columns['Partner Account']]
                objective = $cells[$source.Columns['Project Objective']]
                projectType = $type
                status = $status
            }
        }
    )
    [pscustomobject]@{
        exportRowCount = $source.Rows.Count - 1
        projectCount = $projects.Count
        projects = $projects
    }
} finally {
    $archive.Dispose()
}
