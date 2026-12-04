// User-level routes are composed from feature modules.
import * as dashboard from '../features/dashboard.mjs';
import * as domains from '../features/domains.mjs';
import * as email from '../features/email.mjs';
import * as files from '../features/files.mjs';
import * as databases from '../features/databases.mjs';
import * as security from '../features/security.mjs';
import * as account from '../features/account.mjs';
import * as advanced from '../features/advanced.mjs';
import * as twofa from '../features/twofa.mjs';
import * as passkeys from '../features/passkeys.mjs';
import * as clientPortal from '../features/client-portal.mjs';
import * as onboarding from '../features/onboarding.mjs';
import * as siteAudit from '../features/site-audit.mjs';
import * as imapMigration from '../features/imap-migration.mjs';
import * as push from '../features/push.mjs';
import * as migrationWizard from '../features/migration-wizard.mjs';
import * as dmarc from '../features/dmarc.mjs';
import * as domainTransfer from '../features/domain-transfer.mjs';
import * as hostedApps from '../features/hosted-apps.mjs';
import * as wizards from '../features/wizards.mjs';
import * as help from '../features/help.mjs';
import { register as registerNotifications } from '../features/notifications.mjs';
import { register as registerWebdisk } from '../features/webdisk.mjs';
import { register as registerAppCatalog } from '../features/app-catalog.mjs';

const features = [dashboard, domains, email, files, databases, security, account, advanced, twofa, passkeys, clientPortal, onboarding, siteAudit, imapMigration, push, migrationWizard, dmarc, domainTransfer, hostedApps, wizards, help, { register: registerNotifications }, { register: registerWebdisk }, { register: registerAppCatalog }];

export function registerUserRoutes(router) {
  for (const f of features) f.register(router);
}
