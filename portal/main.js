import {createClient} from '@supabase/supabase-js'
import {errorMessage} from './errors.js'
import {describe,fieldLabel,allocate,report,estimate,expenseCategories,expenseBreakdown,transactionAmounts,peakAcres,plantingLimit} from './ledger.js'

const local = import.meta.env.DEV && ['127.0.0.1','localhost'].includes(location.hostname)
const url = import.meta.env.VITE_SUPABASE_URL || (local && localStorage.getItem('farm-url'))
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || (local && localStorage.getItem('farm-key'))
const page = document.querySelector('#page')
const message = document.querySelector('#message')
const nav = document.querySelector('nav')
const dialog = document.querySelector('dialog')
const editor = document.querySelector('#editor')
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
const farmBackground = (details={}) => select('Soil condition (your assessment)','soil_condition',[
  ['','Choose soil condition'],['Strong','Strong'],['Average','Average'],['Weak','Weak'],['Unknown','Not sure']
],details.soil_condition||'')+
  '<label>Average crop output per acre<textarea name="crop_yields" rows="3" placeholder="Wheat — 1,500 kg per acre per harvest&#10;Rice — 2,000 kg per acre per harvest">'+esc(details.crop_yields)+'</textarea></label><p>Enter each crop and its usual harvested quantity, including the unit, per acre. Leave blank if you have no harvest history.</p>'
const actions = (type,id) => button('Edit','edit:'+type+':'+id)+button('Delete','delete:'+type+':'+id,'secondary')
function table(title,headers,rows) {
  return `<section><h2>${title}</h2>${rows.length?`<div class="scroll"><table><thead><tr>${headers.map(h=>'<th>'+h+'</th>').join('')}</tr></thead><tbody>${rows.map(row=>'<tr>'+row.map(cell=>'<td>'+cell+'</td>').join('')+'</tr>').join('')}</tbody></table></div>`:'No matching records.'}</section>`
}
const cooldownKey='farm-mail-until:'+url
let mailUntil=Number(sessionStorage.getItem(cooldownKey))||0
function pauseMail(){
  mailUntil=Date.now()+60000
  sessionStorage.setItem(cooldownKey,String(mailUntil))
}
function auth(newFarm=false, pendingEmail='', needsConfirmation=false) {
  dialog.close()
  data=null
  nav.replaceChildren()
  const heading=needsConfirmation?'Confirm your email':newFarm?'Create your farm':'Farmer sign-in'
  page.innerHTML=`<section class="auth"><h1>${heading}</h1>
    <form>${newFarm?input('Farmer name','name')+numeric('Total farm acres','acres','')+farmBackground():''}${input('Email','email','email',pendingEmail,needsConfirmation?'readonly':'required autocomplete="username"')}
    ${needsConfirmation?'<p>Open the latest confirmation email and click the link. If your farm does not open automatically, return here and sign in. You do not need to register again.</p>':input('Password','password','password','',newFarm?'required minlength="8" autocomplete="new-password"':'required autocomplete="current-password"')}
    <p role="status"></p>
    <button>${needsConfirmation?'Continue to sign in':newFarm?'Register':'Sign in'}</button>
    ${button(needsConfirmation?'Change email':newFarm?'Sign in':'Register a farm',newFarm?'login':'signup','secondary')}
    ${newFarm?'':`<p><button type="button" class="secondary" id="mail">${needsConfirmation?'Resend confirmation email':'Forgot password?'}</button></p>`}</form></section>`
  const form=page.querySelector('form')
  const status=form.querySelector('[role="status"]')
  const confirmHint='Check your inbox and spam folder. Open the latest confirmation link, then sign in with your existing password.'
  status.textContent=needsConfirmation?'No email? Check Spam or Junk, then request a new link below.':newFarm?'Use at least 8 characters.':'Use your farm email and password.'
  const resend=form.querySelector('#mail')
  const submit=form.querySelector('button')
  const mailButton=resend||submit
  const label=mailButton.textContent
  let timer
  function busy(value){
    clearTimeout(timer)
    if(!form.isConnected) return
    const seconds=Math.ceil((mailUntil-Date.now())/1000)
    submit.disabled=value
    form.querySelector('[data-action]').disabled=value
    mailButton.disabled=value||seconds>0
    mailButton.textContent=seconds>0?label+' ('+seconds+'s)':label
    if(seconds>0&&!value) timer=setTimeout(()=>busy(false),1000)
  }
  busy(false)
  function showError(error,sendingEmail,email){
    if(!form.isConnected) return
    if(error.code==='email_not_confirmed'||error.message==='Email not confirmed'){
      auth(false,email,true)
    }else if(error.code==='email_address_not_authorized'){
      status.textContent='The email service cannot send to this address. Ask the farm administrator to configure custom SMTP in Supabase.'
    }else if(error.code==='over_email_send_rate_limit'){
      pauseMail()
      status.textContent='The email delivery limit was reached. Use the latest link in your inbox or spam folder. If none arrived, wait up to an hour before requesting another link.'
    }else if(error.code==='user_already_exists'){
      status.textContent='This email is already registered. Choose Sign in and use your original password.'
    }else if(!sendingEmail && (error.code==='invalid_credentials'||error.message==='Invalid login credentials')){
      status.textContent='Incorrect email or password. Check your email and try your password again.'
      form.elements.password.value=''
      form.elements.password.readOnly=false
      form.elements.password.focus()
    }else if(error.status===429 && sendingEmail){
      pauseMail()
      status.textContent='Email requests are temporarily limited. If you already registered, check your inbox and spam folder, confirm your email and choose Sign in. If no email arrived, try again later. The limit may last up to an hour.'
    }else if(error.status===429){
      status.textContent='Too many sign-in attempts. Wait before signing in again.'
    }else status.textContent=errorMessage(error)
  }
  const emailRedirectTo=location.origin+'/'
  if(resend) resend.onclick=async ()=>{
    const field=form.elements.email
    if(resend.disabled||!field.reportValidity()) return
    busy(true)
    status.textContent=needsConfirmation?'Requesting a confirmation link…':'Requesting a password reset link…'
    try {
      const email=field.value.trim()
      const {error}=needsConfirmation?
        await db.auth.resend({type:'signup',email,options:{emailRedirectTo}}):
        await db.auth.resetPasswordForEmail(email,{redirectTo:emailRedirectTo})
      if(error) throw error
      pauseMail()
      status.textContent=needsConfirmation?'If this address needs confirmation, a new link will arrive by email. '+confirmHint:
        'If this email is registered, check your inbox and spam folder for a reset link. Open it in this browser to set your new AgriSmart password.'
    } catch(error){showError(error,true,field.value.trim())}
    finally {busy(false)}
  }
  form.onsubmit=async event=>{
    event.preventDefault()
    if(submit.disabled) return
    if(needsConfirmation) return auth(false,pendingEmail)
    const {password,name,acres,soil_condition,crop_yields}=Object.fromEntries(new FormData(form))
    const email=form.elements.email.value.trim()
    busy(true)
    form.elements.password.readOnly=true
    status.textContent=newFarm?'Registering…':'Signing in…'
    try {
      const result=newFarm?await db.auth.signUp({email,password,options:{data:{name,acres:Number(acres),soil_condition,crop_yields:crop_yields.trim()},emailRedirectTo}}):
        await db.auth.signInWithPassword({email,password})
      if(result.error) throw result.error
      if(!result.data.session && form.isConnected){
        if(newFarm) pauseMail()
        auth(false,email,true)
      }
    } catch(error) {showError(error,newFarm,email)}
    finally {
      form.elements.password.readOnly=false
      busy(false)
    }
  }
}
function resetPassword(){
  dialog.close()
  data=null
  nav.replaceChildren()
  message.textContent=''
  page.innerHTML=`<section class="auth"><h1>Reset farm password</h1>
    <p>Choose at least 8 characters for ${esc(user.email)}.</p>
    <form>${input('New password','password','password','','required minlength="8" autocomplete="new-password"')}
    ${input('Confirm new password','confirm','password','','required minlength="8" autocomplete="new-password"')}
    <p role="status"></p><button>Save password</button>
    ${button('Cancel and sign out','Sign out','secondary')}</form></section>`
  const form=page.querySelector('form')
  const status=form.querySelector('[role="status"]')
  form.onsubmit=async event=>{
    event.preventDefault()
    const password=form.elements.password.value
    if(password!==form.elements.confirm.value){
      status.textContent='Enter the same password in both fields.'
      return
    }
    const submit=form.querySelector('button')
    if(submit.disabled) return
    submit.disabled=true
    status.textContent='Saving…'
    try {
      const {error}=await db.auth.updateUser({password})
      if(error) throw error
      if(!form.isConnected) return
      form.reset()
      const result=await db.auth.signOut({scope:'local'})
      if(result.error){
        status.textContent='Password saved. Sign out to use your new password.'
        return
      }
      message.textContent='Password saved. Sign in with your new AgriSmart password.'
    } catch(error){status.textContent=errorMessage(error)}
    finally {submit.disabled=false}
  }
}
async function openFarm(owner) {
  if(recovering || user?.id!==owner) return
  page.textContent='Loading farm…'
  try {
    await load()
  } catch(error) {
    if(recovering || user?.id!==owner) return
    const reason=error.code==='PGRST205'
      ? 'You are signed in. The farm tables are unavailable. Ask the project owner to check the database setup, then retry.'
      : errorMessage(error)
    page.innerHTML=`<section class="auth"><h2>Could not load your farm</h2>
      <p role="alert">${esc(reason)}</p>
      ${button('Retry','retry-load')} ${button('Sign out','Sign out','secondary')}</section>`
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
  if(user?.id!==owner || recovering) return
  const ledger=Object.fromEntries(tables)
  const initial=Number(user.user_metadata.acres)
  if(!ledger.profiles.length && initial>0 && initial<1e8){
    const {error}=await db.from('farm_profiles')
      .upsert({owner,name:user.user_metadata.name?.trim()||user.email,acres:initial},{onConflict:'owner',ignoreDuplicates:true})
    if(error) throw error
    const {data:profile,error:readError}=await db.from('farm_profiles').select('*').eq('owner',owner).single()
    if(readError) throw readError
    if(user?.id!==owner || recovering) return
    ledger.profiles.push(profile)
  }
  data=ledger
  draw()
}
function expensePanel(entries,fields,cost){
  const rows=expenseBreakdown(entries).map(({name,total,items})=>{
    const label=`<span>${esc(name)}</span><b>${money(total)}</b>`
    if(!items.length) return `<div class="empty-category">${label}</div>`
    return `<details><summary>${label}</summary>${items.map(e=>
      `<div class="charge"><div>${esc(describe(fields.get(e.planting)))}
        <small>${esc(e.bill?e.day.slice(0,7):e.day)}${e.note?' · '+esc(e.note):''}</small></div>
        <b>${money(Math.round(e.amount*100))}</b></div>`).join('')}</details>`
  })
  return `<section><h2>Expense categories</h2>
    <p>Open a category to see each charge. Electricity includes the share assigned to each planting.</p>
    <div class="expense-list">${rows.join('')}</div>
    <div class="expense-total"><span>Total expenses</span><b>${money(cost)}</b></div></section>`
}
function draw(){
  const profile=data.profiles[0] || {name:user.user_metadata.name||user.email}
  nav.innerHTML=['Dashboard','Crop entries','Electricity','Model','Profile','Sign out'].map(v=>button(v,v)).join('')
  for(const item of nav.children) item.setAttribute('aria-current',item.textContent===state.view)
  const heading='<h1>'+esc(state.view==='Dashboard'?profile.name:state.view)+'</h1>'
  if(state.view==='Profile'){
    page.innerHTML=heading+'<section><h2>'+esc(profile.name)+'</h2><p>'+esc(user.email)+'</p><p>'+esc(profile.village)+' · '+esc(profile.acres??'—')+' acres</p>'+button('Edit profile','edit:profiles')+'</section>'
    page.querySelector('section').insertAdjacentHTML('beforeend','<p>Soil condition — '+esc(user.user_metadata.soil_condition||'Not recorded')+'</p><p>Average crop output per acre</p><p style="white-space:pre-wrap">'+esc(user.user_metadata.crop_yields||'No harvest history recorded')+'</p>')
    return
  }
  const bills=state.view==='Electricity'
  const crops=[...new Set(data.fields.map(p=>p.crop))].sort()
  if(!crops.includes(state.crop)) state.crop=''
  const options=[...new Set(data.fields.map(p=>p.variety).filter(Boolean))].sort()
  if(!options.includes(state.variety)) state.variety=''
  const filters=`<form id="filters" class="grid">${input('Month','month','month',state.month,'')}
    ${bills?'':select('Crop','crop',[['*','All crops'],...crops.map(c=>[c,c])],state.crop||'*')+
      select('Variety','variety',[['*','All varieties'],...options.map(v=>[v,v])],state.variety||'*')+input('Search','q','search',state.q,'')}
    <div class="row"><button>Apply</button>${button('Clear','clear','secondary')}</div></form>`
  if(bills){
    page.innerHTML=heading+button('Add bill','edit:bills')+filters+
      '<p>Shared bills are split by acres across plantings growing during the billing month. Editing dates or acres recalculates past shares.</p>'+
      table('Monthly bills',['Month','Units','Rate','Total','Crop expenses','Actions'],
      data.bills.filter(b=>b.month.startsWith(state.month)).sort((a,b)=>b.month.localeCompare(a.month)).map(b=>
        [esc(b.month.slice(0,7)),b.units,b.rate,money(Math.round(b.total*100)),
          b.separate?'Separate':allocate(b,data.fields).map(e=>esc(describe(data.fields.find(p=>p.id===e.planting)))+' · '+money(Math.round(e.amount*100))).join('<br>')||'Unassigned',
          actions('bills',b.id)+button('Download','receipt:'+b.id)]))
    return
  }
  const {fields,entries,plots,cost,sale,crops:totals,varieties}=report(data,state)
  const result=n=>'<strong class="'+(n<0?'loss':'gain')+'">'+(n<0?'Loss ':n>0?'Profit ':'Break-even ')+money(Math.abs(n))+'</strong>'
  const summary=(title,rows,detail=false)=>table(title,
    ['Crop',...(detail?['Variety']:[]),'Profit / loss','Expenses','Sales','Electricity included','Acres','Expenses / acre','Sales / acre','Net / acre'],
    rows.map(g=>[esc(g.crop),...(detail?[esc(g.variety||'Unspecified')]:[]),result(g.sale-g.cost),
      money(g.cost),money(g.sale),money(g.power),g.area/100,...[g.cost,g.sale,g.sale-g.cost].map(n=>money(n*100/g.area))]))
  if(state.view==='Model'){
    const history=report(data).plots
    page.innerHTML=heading+'<section><h2>Expected profit or loss</h2><p>K-nearest neighbors (KNN) regression uses your three closest earlier harvests of the same crop, based on variety and acreage. Each needs sales and expenses. The average net per acre is multiplied by the new planting area.</p><p>Estimates cover the whole season. Recorded results include allocated electricity. A growing crop may still have sales to come.</p></section>'+
      table('Growing crops',['Planting','Estimated net','Recorded net so far'],history.filter(p=>!p.harvested||p.harvested>today()).map(p=>{
        const net=estimate(p,history)
        return [esc(describe(p)),net===null?'Need 3 earlier harvests':result(net),result(p.sale-p.cost)]
      }))
    return
  }
  const unassigned=data.bills.filter(b=>!b.separate&&b.month.startsWith(state.month)&&!allocate(b,data.fields).length)
  const peak=peakAcres(data.fields)
  const used=peakAcres(data.fields,today(),today())
  const capacity=Number(profile.acres)
  const land=capacity?'Farm acres: '+capacity+' · Planted today: '+used+' · Available today: '+Math.max(0,Math.round((capacity-used)*100)/100):'Set total farm acres before adding a planting.'
  const warning=capacity && peak>capacity?'<p role="alert">Overlapping plantings use up to '+peak+' acres on a '+capacity+'-acre farm. Edit the planting acres or dates, or correct your farm size.</p>':''
  page.innerHTML=heading+'<p>'+land+'</p>'+warning+
    '<div class="row">'+button('Add planting','edit:fields')+
    (data.fields.length?button('Add expense','edit:entries')+button('Record sale','sale'):'')+
    button('Add electricity bill','edit:bills')+button(capacity?'Edit farm acres':'Set farm acres','edit:profiles')+'</div>'+filters+
    '<div class="grid">'+[['Expenses',cost],['Sales',sale],['Profit / loss',sale-cost]].map(([label,n])=>
      `<div class="card">${label}<b class="${n<0?'loss':''}">${money(n)}</b></div>`).join('')+'</div>'+
    (unassigned.length?'<p role="alert">'+unassigned.length+' bill(s) have no matching planting. Assign them in Electricity to include them in expenses.</p>':'')+
    '<p>Profit / loss = sales − expenses, including assigned electricity. '+(state.q||state.month?'Only matching transactions are shown.':'')+'</p>'+
    expensePanel(entries,fields,cost)+summary('By crop',totals)+summary('By variety',varieties,true)+
    table('Plantings',['Crop & field','Acres','Harvest','Days','Expenses','Sales','Net','Actions'],plots.map(p=>[
      esc(describe(p)),p.acres,esc(p.harvested||'Growing'),Math.max(0,(Date.parse(p.harvested||today())-Date.parse(p.planted))/86400000),
      money(p.cost),money(p.sale),money(p.sale-p.cost),actions('fields',p.id)]))+
    table('Transactions',['Date','Planting','Category','Amount','Note','Actions'],entries.map(e=>[
      esc(e.bill?e.day.slice(0,7):e.day),esc(describe(fields.get(e.planting))),esc(e.category),money(Math.round(e.amount*100)),esc(e.note),e.bill?button('Edit bill','edit:bills:'+e.id):actions('entries',e.id)]))
}

function setupTransactionAmount(kind){
  const {planting,basis,amount}=editor.elements
  const preview=editor.querySelector('.amount-preview')
  const caption=editor.querySelector('.amount-caption')
  function update(){
    const acres=Number(data.fields.find(p=>p.id===planting.value)?.acres)
    amount.disabled=!basis.value
    amount.setCustomValidity('')
    caption.textContent=!basis.value?'Amount (PKR)':basis.value==='acre'?kind+' per acre (PKR)':'Total '+kind.toLowerCase()+' (PKR)'
    const amounts=transactionAmounts(amount.value,acres,basis.value)
    if(amount.value && basis.value && !amounts) amount.setCustomValidity('Enter an amount that gives a total between 0.01 and 99,999,999,999.99.')
    preview.textContent=acres+' planted '+(acres===1?'acre':'acres')
    if(amounts) preview.textContent+=' · Rs. '+money(amounts.rate)+' per acre · Total Rs. '+money(amounts.total)
    return amounts
  }
  // Never reinterpret a previously saved total as a per-acre price.
  basis.onchange=()=>{amount.value='';update();amount.focus()}
  planting.onchange=amount.oninput=update
  update()
  return update
}

function edit(type,id,action){
  const row=type==='profiles'?data.profiles[0]||{name:user.user_metadata.name||user.email}:data[type].find(r=>r.id===id)||{}
  const remove=action==='delete'
  const sale=type==='entries' && (id?row.category==='Sale':action==='sale')
  const kind=sale?'Sale':'Expense'
  const categories=expenseCategories.map(c=>[c,c])
  if(!id) categories.push(['bill','Electricity (open bill)'])
  if(!sale && row.category && !expenseCategories.includes(row.category)) categories.push([row.category,row.category])
  const forms={
    profiles:()=>input('Name','name','text',row.name)+input('Village','village','text',row.village,'')+
      numeric('Total farm acres','acres',row.acres)+farmBackground(user.user_metadata),
    fields:()=>input('Crop name','crop','text',row.crop)+input('Variety (optional)','variety','text',row.variety,'list="varieties" placeholder="Enter a variety"')+
      '<datalist id="varieties">'+[...new Set(data.fields.map(p=>p.variety).filter(Boolean))].map(v=>'<option value="'+esc(v)+'"></option>').join('')+'</datalist>'+
      input('Field name (optional)','field','text',fieldLabel(row),'placeholder="Only needed to distinguish plots"')+
      numeric('Acres planted','acres',row.acres)+input('Planting date','planted','date',row.planted||today())+
      input('Harvest date','harvested','date',row.harvested,'')+'<div class="amount-preview" role="status"></div>',
    entries:()=>select('Planting','planting',data.fields.map(p=>[p.id,describe(p)+' · '+p.acres+' ac']),row.planting)+
      (sale?'':select('Category','category',categories,row.category||'Labour'))+
      (remove?'':select('How is this '+kind.toLowerCase()+' priced?','basis',[
        ['','Choose how to enter the '+kind.toLowerCase()],['acre','Per acre'],['total','Total for all planted acres']
      ],id?'total':''))+
      numeric(remove?'Amount':'<span class="amount-caption">Amount (PKR)</span>','amount',row.amount)+
      (remove?'':'<div class="amount-preview" role="status"></div>')+
      input('Date','day','date',row.day||today())+input('Note','note','text',row.note,''),
    bills:()=>input('Billing month','month','month',row.month?.slice(0,7)||today().slice(0,7))+
      numeric('Units','units',row.units,0)+numeric('Rate per unit','rate',row.rate)+
      select('Charge to','planting',[['shared','Split by active acres'],['separate','Keep separate'],...data.fields.map(p=>[p.id,describe(p)])],
        row.separate?'separate':row.planting||'shared')+
      '<p>Enter each bill once. Shared bills use all plantings active that month. A single planting receives the full bill.</p>'
  }
  dialog.querySelector('p').textContent=''
  const title=type==='entries'?(remove?'Delete ':id?'Edit ':sale?'Record ':'Add ')+kind.toLowerCase():names[type]
  editor.innerHTML='<h2>'+title+'</h2><fieldset '+(remove?'disabled':'')+'>'+forms[type]()+'</fieldset><button>'+
    (remove?'Confirm deletion':'Save')+'</button> '+button('Cancel','cancel','secondary')
  const calculate=type==='entries'&&!remove?setupTransactionAmount(kind):null
  let checkArea
  if(!remove && (type==='fields'||type==='profiles')){
    const alert=dialog.querySelector('p')
    checkArea=()=>{
      const values=Object.fromEntries(new FormData(editor))
      if(type==='profiles'){
        const peak=peakAcres(data.fields)
        alert.textContent=row.acres && values.acres && Number(values.acres)<peak?
          'Overlapping plantings use '+peak+' acres. Correct their acres or dates before setting a lower limit.':''
      }else{
        const {available,error}=plantingLimit(data.fields,data.profiles[0]?.acres,values,row)
        editor.querySelector('.amount-preview').textContent=available==null?'':available+' acres available for these dates. Land is free the day after harvest.'
        alert.textContent=error
      }
      return !alert.textContent
    }
    for(const name of ['acres','planted','harvested']){
      if(editor.elements[name]) editor.elements[name].oninput=checkArea
    }
    checkArea()
  }
  dialog.showModal()
  if(type==='entries' && !id && !sale){
    editor.elements.category.onchange=()=>{
      if(editor.elements.category.value!=='bill') return
      const planting=editor.elements.planting.value
      const month=editor.elements.day.value.slice(0,7)
      dialog.close()
      edit('bills')
      editor.elements.planting.value=planting
      if(month) editor.elements.month.value=month
    }
  }
  const owner=user.id
  editor.onsubmit=async event=>{
    event.preventDefault()
    if(owner!==user?.id) return
    if(checkArea && !checkArea()) return
    const values=Object.fromEntries(new FormData(editor))
    if(calculate){
      delete values.basis
      if(sale) values.category='Sale'
      const amounts=calculate()
      if(!amounts){editor.reportValidity();return}
      values.amount=(amounts.total/100).toFixed(2)
    }
    for(const k in values) values[k]=values[k].trim()||null
    if(values.month) values.month+='-01'
    if(type==='fields' && !remove){
      values.variety=values.variety||''
      // Supabase requires a nonempty field. Omit the repeated crop label in the UI.
      values.field=values.field||values.crop
    }
    if(type==='bills' && !remove){
      values.separate=values.planting==='separate'
      if(values.separate||values.planting==='shared') values.planting=null
    }
    editor.querySelector('button').disabled=true
    try{
      let background
      if(type==='profiles'){
        background={soil_condition:values.soil_condition,crop_yields:values.crop_yields||''}
        delete values.soil_condition
        delete values.crop_yields
      }
      const table=db.from('farm_'+type)
      const query=type==='profiles'?table.upsert({...values,owner}):
        id?(remove?table.delete():table.update(values)).eq('id',id).eq('owner',owner):table.insert({...values,owner})
      const {error}=await query.select('owner').single()
      if(error) throw error
      if(background){
        const updated=await db.auth.updateUser({data:background})
        if(updated.error) throw updated.error
        user=updated.data.user
      }
      dialog.close()
      await load()
    }catch(error){
      const target=dialog.open?dialog.querySelector('p'):message
      target.textContent=error.code==='23503'?'Reassign linked bills and entries first.':
        error.code==='23505' && type==='fields'?'This planting already exists. For a different plot, enter a distinct field name.':
        error.code==='23505'?'This record already exists.':errorMessage(error)
    }finally{editor.querySelector('button').disabled=false}
  }
}
document.addEventListener('submit',event=>{
  if(event.target.id!=='filters')return
  event.preventDefault()
  const f=new FormData(event.target)
  state.crop=f.get('crop')==='*'?'':f.get('crop')||''
  state.variety=f.get('variety')==='*'?'':f.get('variety')||''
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
  if(cmd==='retry-load' && user)return openFarm(user.id)
  if(cmd==='signup'||cmd==='login')return auth(cmd==='signup',event.target.form.elements.email.value.trim())
  if(cmd==='Sign out'){
    const {error}=await db.auth.signOut({scope:'local'})
    if(error)message.textContent=errorMessage(error)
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
  Object.assign(state,{month:'',q:'',crop:'',variety:'',view:cmd==='clear'?state.view:cmd})
  draw()
})
let recovering=false
if(!url||!key||!key.startsWith('sb_publishable_')){
  page.textContent='Farm access is awaiting Supabase configuration.'
  if(local){
    page.innerHTML=`<section class="auth"><h2>Connect your farm portal</h2>
      <p>Open your <a href="https://supabase.com/dashboard" target="_blank" rel="noopener">Supabase project</a> and click Connect. Copy the project URL and publishable key.</p>
      <form>${input('Project URL','project','url',url||'')}
      ${input('Publishable key (sb_publishable_…)','publicKey')}
      <p>Use only the public key. These settings are saved in this browser.</p>
      <button>Connect to Supabase</button></form></section>`
    page.querySelector('form').onsubmit=async event=>{
      event.preventDefault()
      const fields=new FormData(event.currentTarget)
      const project=fields.get('project').trim().replace(/\/$/,'')
      const publicKey=fields.get('publicKey').trim()
      if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(project)||!/^sb_publishable_[\w-]+$/.test(publicKey)){
        message.textContent='Enter the https://…supabase.co project URL and a publishable key.'
        return
      }
      try {
        const response=await fetch(project+'/auth/v1/settings',{headers:{apikey:publicKey},redirect:'error'})
        if(!response.ok) throw new Error()
        localStorage.setItem('farm-url',project)
        localStorage.setItem('farm-key',publicKey)
        location.reload()
      } catch {
        message.textContent='Could not connect. Check your internet connection, project URL and publishable key.'
      }
    }
  }
}else{
  const callback=new URLSearchParams(location.hash.slice(1))
  const expired=callback.get('error_code')==='otp_expired'
  db=createClient(url,key)
  db.auth.onAuthStateChange((event,session)=>{
    if(session?.user && (event==='PASSWORD_RECOVERY' ||
      (event==='INITIAL_SESSION' && callback.get('type')==='recovery' &&
        callback.get('access_token')===session.access_token && session.access_token))){
      user=session.user
      recovering=true
      resetPassword()
      return
    }
    if(recovering && session?.user.id===user?.id) return
    if(session?.user.id===user?.id&&event!=='INITIAL_SESSION')return
    recovering=false
    user=session?.user
    message.textContent=expired && event==='INITIAL_SESSION'?'This email link expired or was already used. Choose Forgot password? for a fresh link.':''
    auth()
    if(user){
      page.textContent='Loading farm…'
      Object.assign(state,{month:'',crop:'',variety:'',q:'',view:'Dashboard'})
      setTimeout(()=>openFarm(session.user.id),0)
    }
  })
}
