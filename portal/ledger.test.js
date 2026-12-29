import test from 'node:test'
import {peakAcres,plantingLimit,describe,fieldLabel} from './ledger.js'
test('optional field names display once and preserve named plots',()=>{
  const p={crop:'Wheat',field:'Wheat',variety:'A',planted:'2025-01-01'}
  assert.equal(fieldLabel(p),'')
  assert.equal(describe(p),'Wheat · A · 2025-01-01')
  assert.equal(describe({...p,field:'East'}),'Wheat · A · East · 2025-01-01')
})
import assert from 'node:assert/strict'
import {allocate,report,estimate,expenseBreakdown,transactionAmounts} from './ledger.js'

test('expense pricing uses planting acres and saves a single rounded total',()=>{
  assert.deepEqual(transactionAmounts('1000',5,'acre'),{rate:100000,total:500000})
  assert.deepEqual(transactionAmounts('5000',5,'total'),{rate:100000,total:500000})
  assert.equal(transactionAmounts('10.01',2.5,'acre').total,2503)
  assert.equal(transactionAmounts('100',3,'total').total,10000)
  assert.equal(transactionAmounts('100',3,'total').rate,3333)
  assert.equal(transactionAmounts('0.01',0.1,'acre'),null)
  assert.equal(transactionAmounts('100',2,''),null)
})

const base={crop:'Wheat',variety:'A',planted:'2025-01-02',harvested:'2025-05-07',acres:1}
test('12-acre farm applies one limit across plantings, varieties and seasons',()=>{
  const first={...base,id:'a',acres:8}
  const second={...base,id:'b',crop:'Rice',acres:4}
  const next={...base,id:'c',acres:12,planted:'2025-05-08',harvested:null}
  assert.ok(plantingLimit([],12,{...base,acres:15}).error)
  assert.ok(plantingLimit([],null,base).error)
  assert.equal(plantingLimit([first],12,second).error,'')
  assert.equal(plantingLimit([first,second],12,next).available,12)
  assert.equal(plantingLimit([first,second],12,{...next,planted:first.harvested}).available,0)
  assert.equal(peakAcres([first,second,next]),12)
  assert.equal(plantingLimit([first,second],12,first,first).available,8)
  assert.ok(plantingLimit([first,second],12,{...first,acres:8.01},first).error)
  assert.equal(plantingLimit([first,second],12,{...base,acres:7}, {...first,acres:15}).error,'')
  assert.equal(peakAcres([{...base,acres:0.1},{...base,acres:0.2}]),0.3)
})
const fields=[{...base,id:'1'},{...base,id:'2',variety:'B',acres:2},{...base,id:'3',crop:'Rice',planted:'2025-06-10',harvested:null}]
const bill={id:'bill',month:'2025-05-01',total:100}
test('per-acre and whole-planting sales give the same revenue and net',()=>{
  for(const [amount,basis] of [[1200,'acre'],[2400,'total']]){
    const sale=transactionAmounts(amount,fields[1].acres,basis)
    const entries=[{planting:'2',day:'2025-05-17',category:'Sale',amount:sale.total/100}]
    const r=report({fields,entries,bills:[{...bill,planting:'2'}]})
    assert.equal(r.sale,240000)
    assert.equal(r.sale-r.cost,230000)
    assert.equal(r.plots[1].sale/fields[1].acres,120000)
  }
})
const data={fields,bills:[bill],entries:[
  {planting:'1',day:'2025-05-03',amount:90,category:'Sale'},
  {planting:'2',day:'2025-05-01',amount:30,category:'Labour'}
]}
test('crop and variety totals include only their own share, before filtering',()=>{
  const r=report(data)
  assert.deepEqual(r.varieties.map(p=>p.sale-p.cost),[5667,-9667,0])
  assert.deepEqual(r.crops.map(p=>p.cost),[13000,0])
  assert.equal(report(data,{month:'2025-05',crop:'Wheat',variety:'B'}).cost,9667)
  assert.equal(report(data,{q:'electricity'}).cost,10000)
  assert.equal(report(data,{month:'2025-06'}).cost,0)
})
test('assignment, editing, deletion and excluded months',()=>{
  assert.equal(report({...data,bills:[{...bill,planting:'1'}]}).plots[0].power,10000)
  assert.equal(report({...data,bills:[{...bill,total:60}]}).cost,9000)
  assert.equal(report({...data,bills:[]}).cost,3000)
  assert.deepEqual(allocate({...bill,separate:true},fields),[])
  assert.deepEqual(allocate({...bill,month:'2024-12-01'},fields),[])
  assert.equal(allocate({...bill,total:0.01},fields)[0].amount,0.01)
})
test('category details reconcile with filtered expenses and exclude sales',()=>{
  const extra={planting:'2',day:'2025-05-10',category:'Labour',amount:0.05}
  const ledger={...data,entries:[...data.entries,extra,{...extra,category:'Spray',amount:45.07}]}
  const r=report(ledger,{crop:'Wheat',month:'2025-05',variety:'B'})
  const rows=expenseBreakdown(r.entries)
  const group=name=>rows.find(row=>row.name===name)
  assert.equal(group('Labour').items.length,2)
  assert.equal(group('Labour').total,3005)
  assert.equal(group('Spray').total,4507)
  assert.equal(group('Seed').total,0)
  assert.equal(group('Electricity').total,6667)
  assert.equal(rows.reduce((sum,row)=>sum+row.total,0),r.cost)
  const all=expenseBreakdown(report(ledger).entries)
  assert.equal(all.some(row=>row.name==='Sale'),false)
  assert.equal(all.find(row=>row.name==='Electricity').total,10000)
  assert.equal(expenseBreakdown(report(ledger,{q:'spray'}).entries).reduce((sum,row)=>sum+row.total,0),4507)
})
test('estimate uses only earlier sold same-crop harvests including their costs',()=>{
  const p={...base,planted:'2026-01-01',acres:2}
  const rows=[1,2,3].map(id=>({...base,id:String(id),sale:10000,cost:4000}))
  assert.equal(estimate(p,rows),12000)
  for(const change of [{crop:'Rice'},{sale:0},{harvested:null},{harvested:'2026-01-05'}]){
    assert.equal(estimate(p,[rows[0],rows[1],{...rows[2],...change}]),null)
  }
})
