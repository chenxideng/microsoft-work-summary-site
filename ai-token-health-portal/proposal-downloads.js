import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { statSync } from 'node:fs';

const directory = fileURLToPath(new URL('./documents/proposals/', import.meta.url));
const proposals = new Map([
  ['en', ['proposal-en.pdf', 'AI-FinOps-Control-Tower-Proposal-EN-v1.pdf']],
  ['zh', ['proposal-zh-Hant.pdf', 'AI-FinOps-Control-Tower-Proposal-TW-v1.pdf']],
  ['zh-CN', ['proposal-zh-Hans.pdf', 'AI-FinOps-Control-Tower-Proposal-CN-v1.pdf']],
]);

export function installProposalDownloads(router, folder = directory) {
  router.get('/api/public/proposal', (req, res, next) => {
    const selected = typeof req.query.language === 'string' ? proposals.get(req.query.language) : null;
    if (!selected) return res.status(400).json({ error: 'Select English, Traditional Chinese or Simplified Chinese before downloading.' });
    const filename = path.join(folder, selected[0]);
    const file = statSync(filename, { throwIfNoEntry: false });
    if (!file?.isFile()) return res.status(503).json({ error: 'This proposal is not available. Please contact the provider.' });
    res.set('Cache-Control', 'no-store').attachment(selected[1]);
    res.sendFile(filename, error => { if (error) next(error); });
  });
}
