/** Portal-ready filing packets, upload files, and workpapers. */
export { generateEfw2File, type Efw2EmployeeWage, type Efw2Employer, type Efw2RvMode } from './efw2.ts';
export {
  generateIcesaFile,
  generateSutaCsv,
  type IcesaEmployeeQuarter,
  type IcesaPacketInput,
} from './icesa.ts';
export { generateNachaFile, type NachaDepositEntry, type NachaOriginator } from './nacha.ts';
export {
  build1099NecWorkpaper,
  buildForm940Workpaper,
  buildForm941Workpaper,
  buildW2W3Workpaper,
  type Form1099NecWorkpaper,
  type Form940ScheduleARow,
  type Form940Workpaper,
  type Form940WorkpaperOptions,
  type Form941Workpaper,
  type W2SummaryBox,
  type W3SummaryWorkpaper,
} from './workpapers.ts';
export {
  buildEftps941Sheet,
  buildLouisianaLaTapSheet,
  buildStateSutaSheet,
  buildStateWithholdingSheet,
  type PortalEntryLine,
  type PortalEntrySheet,
} from './portal-sheets.ts';
export {
  buildEftpsRunDepositPacket,
  EFTPS_TAX_TYPE_940,
  EFTPS_TAX_TYPE_941,
  monthlyDepositDueDate,
  nextCalendarDay,
  type EftpsRunDepositPacket,
} from './eftps-deposit.ts';
export { generateLawatsCsvFile, generateLawatsTxtFile, roundCentsToWholeDollars, type LawatsEmployeeQuarter, type LawatsPacketInput } from './lawats.ts';
export { validateEfw2AccuWage, type AccuWageResult } from './efw2-accuwage.ts';
export { buildStoreEfw2Packet, buildStoreStateUiPacket, type FilingFilePacket } from './store-exports.ts';
