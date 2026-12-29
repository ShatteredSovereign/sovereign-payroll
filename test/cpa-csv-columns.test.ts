import assert from 'node:assert/strict';
import { it } from 'node:test';
import { parseEmployeeCsv } from '../src/ui/csv-import.ts';

it('accepts plain-language employee columns and previously exported column names', () => {
  const row = '\ne1,Catherine Dupuis,123456789,salary,50000,weekly,single,LA\n';
  const old = parseEmployeeCsv('id,fullName,ssn,payType,rate,payFrequency,filingStatus,stateCode' + row);
  const friendly = parseEmployeeCsv('Employee ID,Full name,SSN,Pay type,Rate,Pay frequency,Filing status,State' + row);
  assert.deepEqual(friendly, old);
  assert.throws(() => parseEmployeeCsv('Employee ID,Full name\nx,y'), /missing the column: SSN/);
  assert.throws(() => parseEmployeeCsv('Employee ID,id,Full name\nx,x,y'), /same column more than once/);
});
