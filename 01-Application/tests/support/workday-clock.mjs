// Only the isolated Playwright web server loads this clock. Applications and browsers have no write endpoint.
import fs from 'node:fs';
import path from 'node:path';
const root = fs.realpathSync(process.env.RS_DATA_ROOT);
if (path.dirname(root) !== fs.realpathSync(path.resolve('..', '.test-work')) ||
    !path.basename(root).startsWith('access-') || !process.env.RS_E2E_SECRETS_FILE) throw Error('Expected a browser test dataset');
const filename = path.join(root, 'workday-time');
const systemNow = Date.now;
// A number fixes the time; "offset:<ms>" keeps it running, shifted by that much (suites that must not depend on the hour they run).
Date.now = () => {
  if (!fs.existsSync(filename)) return systemNow();
  const text = fs.readFileSync(filename, 'utf8');
  return text.startsWith('offset:') ? systemNow() + Number(text.slice(7)) : Number(text);
};
