import {createClient} from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY
const page = document.querySelector('#page')
const message = document.querySelector('#message')
const nav = document.querySelector('nav')
const dialog = document.querySelector('dialog')
const editor = document.querySelector('#editor')
const categories = ['Labour','Spray','Seed','Fertilizer','Machinery','Fuel','Irrigation','Land rent','Harvesting','Transport','Storage','Other','Sale']
const esc = value => String(value ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const money = cents => (cents/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})
const today = () => new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10)
const names = {profiles:'Farm profile',fields:'Planting',entries:'Transaction',bills:'Electricity bill'}
const state = {view:'Dashboard',month:'',crop:'',q:''}
let db, user, data
const button = (text,action,style='') => `<button type="button" class="${style}" data-action="${esc(action)}">${esc(text)}</button>`
const input = (title,name,type='text',value='',attrs='required') =>
  `<label>${title}<input name="${name}" type="${type}" value="${esc(value)}" ${attrs}></label>`
const select = (title,name,options,value) =>
  `<label>${title}<select required name="${name}">${options.map(([id,label])=>`<option value="${esc(id)}" ${value===id?'selected':''}>${esc(label)}</option>`).join('')}</select></label>`
const numeric = (title,name,value,min=0.01) => input(title,name,'number',value,`required min="${min}" step="0.01"`)
const describe = p => [p.crop,p.field,p.planted].join(' · ')
const actions = (type,id) => button('Edit','edit:'+type+':'+id)+button('Delete','delete:'+type+':'+id,'secondary')
function table(title,headers,rows) {
  return `<section><h2>${title}</h2>${rows.length?`<div class="scroll"><table><thead><tr>${headers.map(h=>'<th>'+h+'</th>').join('')}</tr></thead><tbody>${rows.map(row=>'<tr>'+row.map(cell=>'<td>'+cell+'</td>').join('')+'</tr>').join('')}</tbody></table></div>`:'No matching records.'}</section>`
}
function auth(newFarm=false) {
  dialog.close()
  data=null
  nav.replaceChildren()
  page.innerHTML=`<section class="auth"><h1>${newFarm?'Create your farm':'Farmer sign-in'}</h1>
    <form>${newFarm?input('Farmer name','name'):''}${input('Email','email','email')}
    ${input('Password','password','password','','required minlength="12"')}
    <p>${newFarm?'Use at least 12 characters.':'Use your farm email and password.'}</p>
    <button>${newFarm?'Register':'Sign in'}</button>
    ${button(newFarm?'Sign in':'Register a farm',newFarm?'login':'signup','secondary')}</form></section>`
  page.querySelector('form').onsubmit=async event=>{
    event.preventDefault()
    const form=event.currentTarget
    const {email,password,name}=Object.fromEntries(new FormData(form))
    form.querySelector('button').disabled=true
    try {
      const result=newFarm?await db.auth.signUp({email,password,options:{data:{name},emailRedirectTo:location.origin}}):
        await db.auth.signInWithPassword({email,password})
      if(result.error) throw result.error
      if(!result.data.session) {
        auth()
        message.textContent='Check your email for the confirmation link, then sign in.'
      }
    } catch(error) {message.textContent=error.message}
    finally {form.querySelector('button').disabled=false}
  }
}
async function load() {
  const owner=user.id
  const tables=await Promise.all(Object.keys(names).map(async type=>{
    const rows=[]
    for(let offset=0;;offset+=500){
      const {data:batch,error}=await db.from('farm_'+type).select('*').eq('owner',owner)
        .order(type==='profiles'?'owner':'id').range(offset,offset+499)
      if(error) throw error
      rows.push(...batch)
      if(batch.length<500) break
    }
    return [type,rows]
  }))
  if(user?.id!==owner) return
  data=Object.fromEntries(tables)
  draw()
}
function draw(){
  const profile=data.profiles[0] || {name:user.user_metadata.name||user.email}
  nav.innerHTML=['Dashboard','Crop entries','Electricity','Profile','Sign out'].map(v=>button(v,v)).join('')
  for(const item of nav.children) item.setAttribute('aria-current',item.textContent===state.view)
  const heading='<h1>'+esc(state.view==='Dashboard'?profile.name:state.view)+'</h1>'
  if(state.view==='Profile'){
    page.innerHTML=heading+'<section><h2>'+esc(profile.name)+'</h2><p>'+esc(user.email)+'</p><p>'+esc(profile.village)+' · '+esc(profile.acres??'—')+' acres</p>'+button('Edit profile','edit:profiles')+'</section>'
    return
  }
  const bills=state.view==='Electricity'
  const crops=[...new Set(data.fields.map(p=>p.crop))].sort()
  if(!crops.includes(state.crop)) state.crop=''
  const filters=`<form id="filters" class="grid">${input('Month','month','month',state.month,'')}
    ${bills?'':select('Crop','crop',[['*','All crops'],...crops.map(c=>[c,c])],state.crop||'*')+input('Search','q','search',state.q,'')}
    <div class="row"><button>Apply</button>${button('Clear','clear','secondary')}</div></form>`
  if(bills){
    page.innerHTML=heading+button('Add bill','edit:bills')+filters+table('Monthly bills',['Month','Units','Rate','Total','Actions'],
      data.bills.filter(b=>b.month.startsWith(state.month)).sort((a,b)=>b.month.localeCompare(a.month)).map(b=>
        [esc(b.month.slice(0,7)),b.units,b.rate,money(Math.round(b.total*100)),actions('bills',b.id)+button('Download','receipt:'+b.id)]))
    return
  }
  const fields=new Map(data.fields.filter(p=>!state.crop||state.crop===p.crop).map(p=>[p.id,{...p,cost:0,sale:0,count:0}]))
  const entries=data.entries.filter(e=>{
    const p=fields.get(e.planting)
    if(!p||!e.day.startsWith(state.month)||![describe(p),e.category,e.note].join(' ').toLowerCase().includes(state.q.toLowerCase())) return false
    p[e.category==='Sale'?'sale':'cost']+=Math.round(e.amount*100)
    p.count++
    return true
  }).sort((a,b)=>b.day.localeCompare(a.day))
  const groups=new Map()
  let cost=0,sale=0
  const plots=[...fields.values()].filter(p=>p.count||(!state.month&&!state.q))
  for(const p of plots){
    const g=groups.get(p.crop)||{area:0,cost:0,sale:0}
    g.area+=Math.round(p.acres*100)
    g.cost+=p.cost
    g.sale+=p.sale
    groups.set(p.crop,g)
    cost+=p.cost
    sale+=p.sale
  }
  page.innerHTML=heading+'<div class="row">'+button('Add planting','edit:fields')+
    (data.fields.length?button('Add expense','edit:entries')+button('Record sale','sale'):'')+'</div>'+filters+
    '<div class="grid">'+[['Expenses',cost],['Sales',sale],['Profit / loss',sale-cost]].map(([label,n])=>
      `<div class="card">${label}<b class="${n<0?'loss':''}">${money(n)}</b></div>`).join('')+'</div>'+
    table('Per acre by crop',['Crop','Acres','Expenses / acre','Sales / acre','Net / acre'],
      [...groups].map(([crop,g])=>[esc(crop),g.area/100,...[g.cost,g.sale,g.sale-g.cost].map(n=>money(n*100/g.area))]))+
    table('Plantings',['Crop & field','Acres','Harvest','Days','Expenses','Sales','Net','Actions'],plots.map(p=>[
      esc(describe(p)),p.acres,esc(p.harvested||'Growing'),Math.max(0,(Date.parse(p.harvested||today())-Date.parse(p.planted))/86400000),
      money(p.cost),money(p.sale),money(p.sale-p.cost),actions('fields',p.id)]))+
    table('Transactions',['Date','Planting','Category','Amount','Note','Actions'],entries.map(e=>[
      esc(e.day),esc(describe(fields.get(e.planting))),esc(e.category),money(Math.round(e.amount*100)),esc(e.note),actions('entries',e.id)]))
}

function edit(type,id,action){
  const row=type==='profiles'?data.profiles[0]||{name:user.user_metadata.name}:data[type].find(r=>r.id===id)||{}
  const remove=action==='delete'
  const forms={
    profiles:()=>input('Name','name','text',row.name)+input('Village','village','text',row.village,'')+
      input('Farm acres','acres','number',row.acres,'min="0.01" step="0.01"'),
    fields:()=>input('Crop name','crop','text',row.crop)+input('Field name','field','text',row.field)+
      numeric('Acres planted','acres',row.acres)+input('Planting date','planted','date',row.planted||today())+
      input('Harvest date','harvested','date',row.harvested,''),
    entries:()=>select('Planting','planting',data.fields.map(p=>[p.id,describe(p)]),row.planting)+
      select('Category','category',categories.map(c=>[c,c]),row.category||(action==='sale'?'Sale':'Labour'))+
      numeric('Amount','amount',row.amount)+input('Date','day','date',row.day||today())+input('Note','note','text',row.note,''),
    bills:()=>input('Billing month','month','month',row.month?.slice(0,7)||today().slice(0,7))+
      numeric('Units','units',row.units,0)+numeric('Rate per unit','rate',row.rate)
  }
  dialog.querySelector('p').textContent=''
  editor.innerHTML='<h2>'+names[type]+'</h2><fieldset '+(remove?'disabled':'')+'>'+forms[type]()+'</fieldset><button>'+
    (remove?'Confirm deletion':'Save')+'</button> '+button('Cancel','cancel','secondary')
  dialog.showModal()
  const owner=user.id
  editor.onsubmit=async event=>{
    event.preventDefault()
    if(owner!==user?.id) return
    const values=Object.fromEntries(new FormData(editor))
    for(const k in values) values[k]=values[k].trim()||null
    if(values.month) values.month+='-01'
    editor.querySelector('button').disabled=true
    try{
      const table=db.from('farm_'+type)
      const query=type==='profiles'?table.upsert({...values,owner}):
        id?(remove?table.delete():table.update(values)).eq('id',id).eq('owner',owner):table.insert({...values,owner})
      const {error}=await query.select('owner').single()
      if(error) throw error
      dialog.close()
      await load()
    }catch(error){
      const target=dialog.open?dialog.querySelector('p'):message
      target.textContent=error.code==='23503'?'Move or delete linked entries first.':error.code==='23505'?'This record already exists.':error.message
    }finally{editor.querySelector('button').disabled=false}
  }
}
document.addEventListener('submit',event=>{
  if(event.target.id!=='filters')return
  event.preventDefault()
  const f=new FormData(event.target)
  state.crop=f.get('crop')==='*'?'':f.get('crop')||''
  state.month=f.get('month')
  state.q=f.get('q')||''
  draw()
})
document.addEventListener('click',async event=>{
  const action=event.target.dataset.action
  if(!action)return
  message.textContent=''
  const [cmd,type,id]=action.split(':')
  if(cmd==='cancel')return dialog.close()
  if(cmd==='signup'||cmd==='login')return auth(cmd==='signup')
  if(cmd==='Sign out'){
    const {error}=await db.auth.signOut({scope:'local'})
    if(error)message.textContent=error.message
    return
  }
  if(cmd==='receipt'){
    const bill=data.bills.find(b=>b.id===type)
    const a=document.createElement('a')
    a.download='electricity-'+bill.month+'.txt'
    a.href=URL.createObjectURL(new Blob([`AgriSmart · ${bill.month.slice(0,7)}\nUnits: ${bill.units}\nRate: ${bill.rate}\nTotal: ${bill.total}`],{type:'text/plain'}))
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),1000)
    return
  }
  if(cmd==='edit'||cmd==='delete'||cmd==='sale')return edit(type||'entries',id,cmd)
  Object.assign(state,{month:'',q:'',crop:'',view:cmd==='clear'?state.view:cmd})
  draw()
})
if(!url||!key?.startsWith('sb_publishable_')){
  page.textContent='Farm access is awaiting Supabase configuration.'
}else{
  db=createClient(url,key)
  db.auth.onAuthStateChange((event,session)=>{
    if(session?.user.id===user?.id&&event!=='INITIAL_SESSION')return
    user=session?.user
    message.textContent=''
    auth()
    if(user){
      page.textContent='Loading farm…'
      Object.assign(state,{month:'',crop:'',q:'',view:'Dashboard'})
      setTimeout(()=>{if(user)load().catch(error=>{page.textContent=error.message})},0)
    }
  })
}
