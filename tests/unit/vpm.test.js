import {describe,expect,it,test} from 'vitest';
import {navGroups} from '../../src/lib/nav.js';
import {friday,fleetTime,pending,service,matches,vehicleNumber,lower,fleetTab,entered,readingIssue,unusual,meterText} from '../../src/lib/vpm.js';
test('VPM navigation requires supervisor or admin',()=>{
  for(const role of ['supervisor','admin','fto','emt'])
    expect(navGroups(()=>true,true,role).staff.some(n=>n.to==='/vpm')).toBe(['supervisor','admin'].includes(role));
});
test('warning includes boundary, miles override and local day',()=>{
  const v={active:true,label:'SO-42',info:{barcode:'008',basis:'miles',target:5000,warning:500},latest:{miles:4500,hours:10}};
  expect(matches(v,'42')&&matches(v,'008')&&!matches(v,'08')).toBe(true);
  expect(service(v)[0]).toBe('soon');
  v.latest.miles=5000;
  expect(service(v)[0]).toBe('due');
  expect(pending(v)).toBe(true);
  expect(pending({...v,away:true})).toBe(false);
  expect(friday(fleetTime(new Date('2025-01-04T04:59Z')).slice(0,10))).toBe(true);
});
test('search matches vehicle numbers; a barcode only when typed in full',()=>{
  const fleet=[['SO-67','7368'],['SO-21','6721'],['SO-71','1167'],['SO-6','9']].map(([label,barcode])=>({label,info:{barcode}}));
  const hits=q=>fleet.filter(v=>matches(v,q)).map(v=>v.label);
  expect(hits('SO-67')).toEqual(['SO-67']);
  expect(hits('so 67')).toEqual(['SO-67']);
  expect(hits('so6')).toEqual(['SO-67','SO-6']);
  expect(hits('67')).toEqual(['SO-67']);
  expect(hits('6')).toEqual(['SO-67','SO-6']);
  expect(hits('7368')).toEqual(['SO-67']);
  expect(hits('736')).toEqual([]);
  expect(hits('')).toHaveLength(4);
});
test('vehicle numbers normalize and lower readings are spotted',()=>{
  expect(['so 67','so67','SO-67',' So-067 '].map(vehicleNumber)).toEqual(['SO-67','SO-67','SO-67','SO-067']);
  expect(vehicleNumber('tmu-1')).toBe('TMU-1');
  expect(vehicleNumber('66-08')).toBe('66-08');
  const prev={miles:100,hours:10};
  expect(lower(prev,{miles:'',hours:''})).toBe(false);
  expect(lower(prev,{miles:'99',hours:''})).toBe(true);
  expect(lower(prev,{miles:'100',hours:'9.5'})).toBe(true);
  expect(lower(prev,{miles:'150',hours:'10'})).toBe(false);
  expect(lower({},{miles:'1'})).toBe(false);
});

describe('fleetTab', () => {
  it('puts ambulances, QRV SUVs and everything else on their own tabs', () => {
    expect(fleetTab({ info: { type: 'Ambulance' } })).toBe('Ambulances');
    expect(fleetTab({ info: { type: 'QRV' } })).toBe('SUVs');
    expect(fleetTab({ info: { type: 'suv ' } })).toBe('SUVs');
    expect(fleetTab({ info: { type: 'Specialty' } })).toBe('Other');
    expect(fleetTab({ info: { type: 'Ford Transit' } })).toBe('Other');
    expect(fleetTab({ info: {} })).toBe('Other');
    expect(fleetTab({ label: 'SO-90', info: { type: 'Ford Transit' } })).toBe('Ambulances');
    expect(fleetTab({ label: 'SO-91', info: { type: 'Ford Transit' } })).toBe('Ambulances');
    expect(fleetTab({ label: 'TMU-1', info: { type: 'Specialty' } })).toBe('SUVs');
    expect(fleetTab({ label: 'TMU-2', info: { type: 'Specialty' } })).toBe('Other');
  });
});

describe('bulk readings sheet', () => {
  const van = (extra = {}) => ({ id: 'a', label: 'SO-67', info: { meter: true }, latest: { miles: 18000, hours: 3000 }, ...extra });
  const shared = { time: '2026-12-21T08:00', source: 'ImageTrend' };
  const today = '2026-12-21';
  it('counts a row only once something is typed', () => {
    expect(entered(null)).toBe(false);
    expect(entered({ miles: '' })).toBe(false);
    expect(entered({ hours: '3010' })).toBe(true);
  });
  it('asks for missing numbers, then a reason, a tick and the shared-barcode check', () => {
    expect(readingIssue(van(), { hours: '3010' }, shared, today).field).toBe('miles');
    expect(readingIssue(van(), { miles: '18100' }, shared, today).field).toBe('hours');
    expect(readingIssue(van({ info: { meter: false } }), { miles: '18100' }, shared, today)).toBe(null);
    expect(readingIssue(van(), { miles: '17000', hours: '3010' }, shared, today).field).toBe('note');
    expect(readingIssue(van(), { miles: '17000', hours: '3010', note: 'odometer swap' }, shared, today)).toBe(null);
    expect(readingIssue(van(), { miles: '19500', hours: '3010' }, shared, today).field).toBe('confirm');
    expect(readingIssue(van(), { miles: '19500', hours: '3010', confirm: true }, shared, today)).toBe(null);
    expect(readingIssue(van({ duplicate: true }), { miles: '18100', hours: '3010' }, shared, today).field).toBe('sure');
    expect(readingIssue(van(), { miles: '18100', hours: '3010' }, shared, today)).toBe(null);
  });
  it('flags a check time before the last reading', () => {
    expect(unusual(van({ latest: { miles: 1, hours: 1, checked: '2026-12-21T15:00:00Z' } }), { miles: 2, hours: 2, time: '2026-12-21T08:00' }, today)).toBe(true);
    expect(unusual(van(), { miles: 18010, hours: 3001, time: '2026-12-21T08:00' }, today)).toBe(false);
  });
});

test('mileage and hours stay with their units', () => {
  expect(meterText(null, 'mi')).toBe('—\u00a0mi');
  expect(meterText('', 'h')).toBe('—\u00a0h');
  expect(meterText(30480, 'mi')).toBe('30480\u00a0mi');
  expect(meterText('5,431', 'h')).toBe('5,431\u00a0h');
});
