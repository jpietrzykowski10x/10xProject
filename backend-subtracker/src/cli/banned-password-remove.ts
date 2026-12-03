// Removes a password from the banned list: `npm run banned-password:remove -- '<password>'`
// (on the server `cli/banned-password-remove.js`, see deploy/mydevil/README.md).
import { runBannedPasswordScript } from './banned-password-script.js';

await runBannedPasswordScript('remove', 'banned-password:remove');
