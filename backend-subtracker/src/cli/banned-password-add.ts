// Adds a password to the banned list: `npm run banned-password:add -- '<password>'`
// (on the server `cli/banned-password-add.js`, see deploy/mydevil/README.md).
import { runBannedPasswordScript } from './banned-password-script.js';

await runBannedPasswordScript('add', 'banned-password:add');
