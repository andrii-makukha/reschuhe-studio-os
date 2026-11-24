// Only the isolated Playwright web server loads this clock. Applications and browsers have no write endpoint.
import fs from 'node:fs';
import path from 'node:path';
const root = fs.realpathSync(process.env.RS_DATA_ROOT);
if (path.dirname(root) !== fs.realpathSync(path.resolve('..', '.test-work')) ||
    !path.basename(root).startsWith('access-') || !process.env.RS_E2E_SECRETS_FILE) throw Error('Expected a browser test dataset');
const filename = path.join(root, 'workday-time');
const systemNow = Date.now;
Date.now = () => fs.existsSync(filename) ? Number(fs.readFileSync(filename, 'utf8')) : systemNow();
