export const fieldLabel = p => p.field===p.crop?'':p.field
export const describe = p => [p.crop,p.variety,fieldLabel(p),p.planted].filter(Boolean).join(' · ')
const cents = n => Math.round(Number(n)*100)

// Each planting occupies its land through the harvest date, inclusive.
export function peakAcres(fields,start='',end='',exceptId){
  const changes=new Map()
  for(const p of fields){
    if((exceptId && p.id===exceptId)||(end && p.planted>end)||(p.harvested && p.harvested<start)) continue
    const first=p.planted<start?start:p.planted
    const area=cents(p.acres)
    changes.set(first,(changes.get(first)||0)+area)
    if(p.harvested){
      const after=p.harvested+'~'
      changes.set(after,(changes.get(after)||0)-area)
    }
  }
  let used=0,peak=0
  for(const day of [...changes.keys()].sort()){
    used+=changes.get(day)
    peak=Math.max(peak,used)
  }
  return peak/100
}

export function plantingLimit(fields,capacity,values,original={}){
  if(!capacity) return {error:'Set total farm acres in Profile first.'}
  const {planted,harvested,acres}=values
  if(harvested && harvested<planted) return {error:'Harvest must be on or after planting.'}
  const used=peakAcres(fields,planted,harvested,original.id)
  const available=Math.max(0,cents(capacity)-cents(used))/100
  const reducing=original.id && planted>=original.planted &&
    (!original.harvested || (harvested && harvested<=original.harvested)) &&
    Number(acres)<=Number(original.acres) && (Number(acres)<Number(original.acres) ||
      planted>original.planted || (harvested && harvested!==original.harvested))
  const error=!reducing && Number(acres)>available?
    'You entered '+acres+' acres. Only '+available+' of '+capacity+' farm acres are available for these dates.':''
  return {available,error}
}

// Area is stored to hundredths of an acre. Round the charge only once.
export function transactionAmounts(amount,acres,basis){
  const value=cents(amount),area=cents(acres)
  if(!['acre','total'].includes(basis)||!Number.isSafeInteger(value)||value<=0||
    !Number.isSafeInteger(area)||area<=0) return null
  const total=basis==='acre'?Number((BigInt(value)*BigInt(area)+50n)/100n):value
  if(total<1||total>9999999999999) return null
  return {total,rate:basis==='acre'?value:Math.round(value*100/area)}
}
export const expenseCategories=['Labour','Spray','Seed','Fertilizer','Machinery','Fuel','Irrigation','Land rent','Harvesting','Transport','Storage','Other']

export function expenseBreakdown(entries){
  const groups=new Map([...expenseCategories,'Electricity'].map(name=>[name,{name,total:0,items:[]}]))
  for(const entry of entries){
    if(entry.category==='Sale') continue
    const name=entry.category
    if(!groups.has(name)) groups.set(name,{name,total:0,items:[]})
    const group=groups.get(name)
    group.total+=cents(entry.amount)
    group.items.push(entry)
  }
  return [...groups.values()]
}

// Allocate in cents, awarding leftover cents to the largest remainders.
export function allocate(bill,fields){
  if(bill.separate) return []
  const month=bill.month.slice(0,7)
  const active=fields.filter(p=>bill.planting ? p.id===bill.planting :
    p.planted.slice(0,7)<=month && (!p.harvested || p.harvested.slice(0,7)>=month))
  if(!active.length) return []
  const area=active.reduce((n,p)=>n+BigInt(cents(p.acres)),0n)
  let remaining=cents(bill.total)
  const total=BigInt(remaining)
  const shares=active.map(p=>{
    const weight=total*BigInt(cents(p.acres))
    const amount=Number(weight/area)
    remaining-=amount
    return {p,amount,remainder:weight%area}
  }).sort((a,b)=>Number(b.remainder-a.remainder)||a.p.id.localeCompare(b.p.id))
  return shares.map(({p,amount},i)=>({
    id:bill.id, bill:true, planting:p.id, day:bill.month, category:'Electricity',
    amount:(amount+(i<remaining?1:0))/100, note:bill.planting?'Assigned bill':'Shared by acres'
  }))
}

export function report(data,{crop='',variety='',month='',q=''}={}){
  const fields=new Map(data.fields.map(p=>[p.id,{...p,cost:0,sale:0,power:0,count:0}]))
  const charges=data.bills.flatMap(b=>allocate(b,data.fields))
  const matches=p=>(!crop||p.crop===crop)&&(!variety||p.variety===variety)
  const entries=[...data.entries,...charges].filter(e=>{
    const p=fields.get(e.planting)
    if(!p||!matches(p)||!e.day.startsWith(month)||
      ![describe(p),e.category,e.note].join(' ').toLowerCase().includes(q.toLowerCase())) return false
    p[e.category==='Sale'?'sale':'cost']+=cents(e.amount)
    if(e.bill) p.power+=cents(e.amount)
    p.count++
    return true
  }).sort((a,b)=>b.day.localeCompare(a.day))
  const plots=[...fields.values()].filter(p=>matches(p)&&(p.count||(!month&&!q)))
  function group(byVariety){
    const groups=new Map()
    for(const p of plots){
      const key=JSON.stringify([p.crop,byVariety?p.variety||'':''])
      const g=groups.get(key)||{crop:p.crop,variety:p.variety,area:0,cost:0,sale:0,power:0}
      g.area+=cents(p.acres)
      for(const k of ['cost','sale','power']) g[k]+=p[k]
      groups.set(key,g)
    }
    return [...groups.values()]
  }
  return {fields,plots,entries,crops:group(false),varieties:group(true),
    cost:plots.reduce((s,p)=>s+p.cost,0),sale:plots.reduce((s,p)=>s+p.sale,0)}
}

// KNN regression on realized net per acre. Only compare earlier, sold harvests.
export function estimate(plot,history){
  const neighbors=history.filter(p=>p.crop===plot.crop && p.harvested && p.harvested<plot.planted &&
    p.sale>0 && p.cost>0).map(p=>({
      distance:Math.hypot(Math.log(p.acres/plot.acres),p.variety===plot.variety?0:1),
      net:(p.sale-p.cost)/p.acres,id:p.id
    })).sort((a,b)=>a.distance-b.distance||a.id.localeCompare(b.id)).slice(0,3)
  if(neighbors.length<3) return null
  return Math.round(neighbors.reduce((n,p)=>n+p.net,0)*plot.acres/3)
}
