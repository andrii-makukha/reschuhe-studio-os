import fs from 'node:fs';
import path from 'node:path';
import { getDataSettings } from '../../src/server/config/data-settings';
import { assertPrivateAccessDirectory, initializeAccessEnvironment } from '../../src/server/config/data-environment';
import { initializeStorage } from '../../src/server/database/initialize-storage';
import { migrateStaffAccess } from '../../src/server/database/access-migrations';
import { migrateToSettingsVersion, migrateToRememberedSignIn, migrateToCustomerFeedback, migrateToMailboxChecks, migrateToPickupMail, migrateToDocumentMail, migrateToOrderCards, migrateToInvoiceArchive, migrateToReceptionDocuments, migrateToOverheadVersion, migrateToDirectCostVersion, migrateToEquipmentVersion, migrateToStockCountVersion, migrateToServiceUseVersion, migrateToCatalogVersion, migrateToStockVersion, migrateToDryingVersion, migrateToGeneralWorkVersion, migrateToSigningVersion, migrateToPrivacyVersion, migrateToCameraVersion, migrateToWorkReviewVersion, migrateToCapacityVersion, migrateToDefectListsVersion, migrateToSingleInspectionVersion, migrateToHeicVersion, migrateToPassportVersion, migrateToTimesheetVersion, migrateToAmendmentVersion, migrateToCorrectionVersion, migrateToShiftsVersion, migrateToAftercareVersion, migrateToPickupVersion, migrateToQualityVersion, migrateToTreatmentVersion, migrateToResponsibilityVersion, migrateToPricingVersion, migrateApplicationDatabaseToVersionOneForTests, migrateApplicationDatabaseToVersionTwoForTests, migrateApplicationDatabaseToVersionThreeForTests } from '../../src/server/database/application-migrations';

/** Synthetic fixtures are physically separated from the default development dataset. */
export function createAccessTestRoot(options: { migrate?: boolean; schemaVersion?: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19 | 20 | 21 | 22 | 23 | 24 | 25 | 26 | 27 | 28 | 29 | 30 | 31 | 32 | 33 | 34 | 35 | 36 | 37 | 38 | 39 | 40 | 41 } = {}) {
  const applicationRoot = fs.realpathSync.native(process.cwd());
  const testParent = path.join(path.dirname(applicationRoot), '.test-work');
  try { fs.mkdirSync(testParent, { mode: 0o700 }); }
  catch (error) {
    if (!(typeof error === 'object' && error !== null && 'code' in error && error.code === 'EEXIST')) throw error;
  }
  assertPrivateAccessDirectory(testParent);
  const root = fs.mkdtempSync(path.join(testParent, 'access-'));
  const settings = getDataSettings(applicationRoot, { RS_DATA_ROOT: root });
  try {
    initializeStorage(settings);
    initializeAccessEnvironment(settings, 'test');
    if (options.migrate !== false) {
      if (options.schemaVersion === 1) migrateApplicationDatabaseToVersionOneForTests(settings);
      else if (options.schemaVersion === 2) migrateApplicationDatabaseToVersionTwoForTests(settings);
      else if (options.schemaVersion === 3) migrateApplicationDatabaseToVersionThreeForTests(settings);
      else if (options.schemaVersion === 4) migrateToPricingVersion(settings);
      else if (options.schemaVersion === 5) migrateToResponsibilityVersion(settings);
      else if (options.schemaVersion === 6) migrateToTreatmentVersion(settings);
      else if (options.schemaVersion === 7) migrateToQualityVersion(settings);
      else if (options.schemaVersion === 8) migrateToPickupVersion(settings);
      else if (options.schemaVersion === 9) migrateToAftercareVersion(settings);
      else if (options.schemaVersion === 10) migrateToShiftsVersion(settings);
      else if (options.schemaVersion === 11) migrateToCorrectionVersion(settings);
      else if (options.schemaVersion === 12) migrateToAmendmentVersion(settings);
      else if (options.schemaVersion === 13) migrateToTimesheetVersion(settings);
      else if (options.schemaVersion === 14) migrateToPassportVersion(settings);
      else if (options.schemaVersion === 15) migrateToHeicVersion(settings);
      else if (options.schemaVersion === 16) migrateToSingleInspectionVersion(settings);
      else if (options.schemaVersion === 17) migrateToDefectListsVersion(settings);
      else if (options.schemaVersion === 18) migrateToCapacityVersion(settings);
      else if (options.schemaVersion === 33) migrateToInvoiceArchive(settings);
      else if (options.schemaVersion === 32) migrateToReceptionDocuments(settings);
      else if (options.schemaVersion === 31) migrateToOverheadVersion(settings);
      else if (options.schemaVersion === 30) migrateToDirectCostVersion(settings);
      else if (options.schemaVersion === 29) migrateToEquipmentVersion(settings);
      else if (options.schemaVersion === 28) migrateToStockCountVersion(settings);
      else if (options.schemaVersion === 27) migrateToServiceUseVersion(settings);
      else if (options.schemaVersion === 26) migrateToCatalogVersion(settings);
      else if (options.schemaVersion === 25) migrateToStockVersion(settings);
      else if (options.schemaVersion === 24) migrateToDryingVersion(settings);
      else if (options.schemaVersion === 23) migrateToGeneralWorkVersion(settings);
      else if (options.schemaVersion === 22) migrateToSigningVersion(settings);
      else if (options.schemaVersion === 21) migrateToPrivacyVersion(settings);
      else if (options.schemaVersion === 20) migrateToCameraVersion(settings);
      else if (options.schemaVersion === 19) migrateToWorkReviewVersion(settings);
      else if (options.schemaVersion === 35) migrateToDocumentMail(settings);
      else if (options.schemaVersion === 38) migrateToCustomerFeedback(settings);
      else if (options.schemaVersion === 39) migrateToRememberedSignIn(settings);
      else if (options.schemaVersion === 40) migrateToSettingsVersion(settings);
      else if (options.schemaVersion === 37) migrateToMailboxChecks(settings);
      else if (options.schemaVersion === 36) migrateToPickupMail(settings);
      else if (options.schemaVersion === 34) migrateToOrderCards(settings);
      else migrateStaffAccess(settings);
    }
    return { settings, root, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
  } catch (error) { fs.rmSync(root, { recursive: true, force: true }); throw error; }
}
