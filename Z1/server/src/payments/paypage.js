// Self-contained mobile pay page served at /pay?station=<id>.
// Collects customer data, takes a UPI payment (Razorpay or mock), then shows live charging.
export function payPageHtml() {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1"/>
<title>Zerovolt — Charge</title>
<style>
  * { box-sizing: border-box; }
  body { margin:0; font-family:'Inter',system-ui,-apple-system,'Segoe UI',Roboto,sans-serif; background:#0b1220; color:#0f172a; }
  .wrap { max-width:460px; margin:0 auto; min-height:100vh; background:#f6f8fb; }
  .top { background:linear-gradient(140deg,#0f1b17,#14532d); color:#fff; padding:22px 20px 26px; }
  .brand { display:flex; align-items:center; gap:8px; font-weight:800; font-size:20px; letter-spacing:-0.03em; }
  .brand small { font-weight:600; opacity:.8; font-size:12px; }
  .card { background:#fff; border-radius:16px; margin:16px; padding:18px; box-shadow:0 6px 20px rgba(15,23,42,.06); }
  h2 { margin:0 0 4px; font-size:18px; }
  .muted { color:#64748b; font-size:13px; }
  .row { display:flex; justify-content:space-between; align-items:center; padding:8px 0; font-size:14px; }
  label { display:block; font-size:13px; font-weight:600; color:#334155; margin:12px 0 6px; }
  input { width:100%; padding:12px 13px; border:1px solid #e5e9f0; border-radius:10px; font-size:15px; font-family:inherit; }
  input:focus { outline:none; border-color:#16a34a; box-shadow:0 0 0 3px rgba(22,163,74,.2); }
  .amts { display:grid; grid-template-columns:repeat(4,1fr); gap:8px; margin-top:6px; }
  .amt { padding:12px 0; border:1px solid #e5e9f0; border-radius:10px; text-align:center; font-weight:700; cursor:pointer; background:#fff; font-size:15px; }
  .amt.active { background:#dcfce7; border-color:#16a34a; color:#15803d; }
  .amt.disabled { opacity:.45; cursor:not-allowed; }
  .btn { width:100%; padding:15px; border:none; border-radius:12px; background:#16a34a; color:#fff; font-size:16px; font-weight:700; margin-top:16px; cursor:pointer; }
  .btn:disabled { opacity:.5; }
  .est { background:#f0fdf4; color:#15803d; border-radius:10px; padding:10px 13px; font-size:13px; margin-top:12px; font-weight:600; }
  .err { background:#fee2e2; color:#dc2626; border-radius:10px; padding:10px 13px; font-size:13px; margin-top:12px; }
  .pill { display:inline-flex; align-items:center; gap:6px; font-size:12px; font-weight:700; padding:4px 10px; border-radius:999px; }
  .on { background:#dcfce7; color:#15803d; } .off { background:#fee2e2; color:#dc2626; }
  .gauge { text-align:center; padding:20px 0; }
  .kwh { font-size:46px; font-weight:800; letter-spacing:-.03em; }
  .spin { width:34px;height:34px;border:3px solid #e5e9f0;border-top-color:#16a34a;border-radius:50%;animation:s .8s linear infinite;margin:20px auto;}
  @keyframes s { to { transform:rotate(360deg);} }
  .hide { display:none; }
  .inv { font-size:14px; } .inv .row { border-top:1px dashed #e5e9f0; }
  .check { width:60px;height:60px;border-radius:50%;background:#16a34a;color:#fff;font-size:32px;display:flex;align-items:center;justify-content:center;margin:0 auto 10px; }
</style>
</head>
<body><div class="wrap">
  <div class="top"><div class="brand">⚡ Zerovolt <small>· pay & charge</small></div></div>

  <div id="loading" class="card"><div class="spin"></div><p class="muted" style="text-align:center">Loading station…</p></div>

  <!-- Step 1: details + amount -->
  <div id="form" class="card hide">
    <h2 id="stName">Station</h2>
    <div class="muted" id="stAddr"></div>
    <div class="row"><span class="muted" id="stSpec"></span><span id="stStatus"></span></div>
    <label>Choose connector (gun) *</label>
    <div class="amts" id="conns"></div>
    <label>Mobile number *</label>
    <input id="phone" type="tel" inputmode="numeric" placeholder="10-digit mobile" maxlength="10"/>
    <label>Name</label>
    <input id="name" type="text" placeholder="Your name (optional)"/>
    <label>Vehicle number</label>
    <input id="vehicle" type="text" placeholder="e.g. KA01AB1234 (optional)"/>
    <label>Amount to pay</label>
    <div class="amts" id="amts"></div>
    <input id="amount" type="number" inputmode="numeric" placeholder="Custom ₹" style="margin-top:8px"/>
    <div class="est" id="est"></div>
    <div id="err" class="err hide"></div>
    <button class="btn" id="pay">Pay & start charging</button>
    <p class="muted" style="text-align:center;margin-top:10px;font-size:12px" id="modeNote"></p>
  </div>

  <!-- Step 2: charging -->
  <div id="charging" class="card hide">
    <div style="text-align:center"><span class="pill on">● Charging</span></div>
    <div class="gauge"><div class="kwh" id="cKwh">0.00</div><div class="muted">kWh delivered</div></div>
    <div class="row"><span class="muted">Paid</span><strong id="cPaid"></strong></div>
    <div class="row"><span class="muted">Spent</span><strong id="cCost"></strong></div>
    <div class="row"><span class="muted">Energy budget</span><strong id="cBudget"></strong></div>
    <button class="btn" id="stopBtn" style="background:#dc2626;margin-top:14px">Stop charging</button>
    <p class="muted" style="text-align:center;font-size:12px;margin-top:8px">Charging stops automatically when your balance is used up. Any unused amount is refunded instantly.</p>
  </div>

  <!-- Waiting for charger -->
  <div id="waiting" class="card hide">
    <div class="spin"></div>
    <p class="muted" style="text-align:center" id="waitMsg">Payment received. Starting your charger…</p>
  </div>

  <!-- Step 3: done -->
  <div id="done" class="card hide">
    <div class="check">✓</div>
    <h2 style="text-align:center">Charging complete</h2>
    <div class="inv" style="margin-top:14px">
      <div class="row"><span class="muted">Energy delivered</span><strong id="dKwh"></strong></div>
      <div class="row"><span class="muted">Amount paid</span><strong id="dPaid"></strong></div>
      <div class="row"><span class="muted">Charged</span><strong id="dCost"></strong></div>
      <div class="row"><span class="muted">Refund (unused)</span><strong id="dRefund"></strong></div>
    </div>
    <a id="invBtn" class="btn" style="display:block;text-align:center;text-decoration:none;background:#0f172a" target="_blank" rel="noopener">Download invoice</a>
    <p class="muted" style="text-align:center;font-size:12px;margin-top:12px">Your refund is credited instantly. A receipt has been recorded for your number.</p>
  </div>
</div>
<script>
const $ = id => document.getElementById(id);
const q = new URLSearchParams(location.search);
const stationId = q.get('station');
let station=null, price=0, mode='mock', keyId='', amount=0, paymentId=null, connectorId=null;
const READY=['Available','Preparing'];

function money(n){ return '₹'+Number(n||0).toFixed(2); }
function showErr(m){ $('err').textContent=m; $('err').classList.remove('hide'); }

async function load(){
  if(!stationId){ $('loading').innerHTML='<p class="err">No station specified in the QR link.</p>'; return; }
  const r = await fetch('/api/pay/station/'+stationId);
  if(!r.ok){ $('loading').innerHTML='<p class="err">Station not found.</p>'; return; }
  const d = await r.json(); station=d.station; price=d.station.pricePerKwh; mode=d.mode; keyId=d.keyId;
  $('stName').textContent=d.station.name;
  $('stAddr').textContent=d.station.address;
  $('stSpec').textContent=d.station.connector+' · '+d.station.powerKw+' kW · '+money(price)+'/kWh';
  $('stStatus').innerHTML = d.chargerOnline ? '<span class="pill on">● Ready</span>' : '<span class="pill off">● Offline</span>';
  // connector picker
  const preset=q.get('connector');
  const cbox=$('conns');
  (d.connectors||[]).forEach(c=>{
    const ready=READY.includes(c.status);
    const b=document.createElement('div'); b.className='amt'+(ready?'':' disabled');
    b.innerHTML='#'+c.connectorId+'<div style="font-size:11px;font-weight:500;opacity:.8">'+c.type+' · '+c.status+'</div>';
    if(ready){ b.onclick=()=>selConn(c.connectorId,b); }
    cbox.appendChild(b);
    if(ready && (String(c.connectorId)===String(preset) || connectorId===null)) selConn(c.connectorId,b);
  });
  const amts=$('amts');
  d.suggestedAmounts.forEach(a=>{ const b=document.createElement('div'); b.className='amt'; b.textContent='₹'+a; b.onclick=()=>setAmount(a,b); amts.appendChild(b); });
  $('amount').oninput=()=>{ document.querySelectorAll('.amt').forEach(x=>x.classList.remove('active')); amount=Number($('amount').value)||0; updEst(); };
  $('modeNote').textContent = mode==='mock' ? 'Demo mode — no real payment is taken.' : 'Secured by Razorpay UPI';
  $('loading').classList.add('hide'); $('form').classList.remove('hide');
  if(mode==='disabled'){ $('pay').disabled=true; $('pay').textContent='Payments not available'; $('modeNote').textContent='Online payments are not configured yet.'; }
  $('pay').onclick=pay;
}
function selConn(id,el){ connectorId=id; document.querySelectorAll('#conns .amt').forEach(x=>x.classList.remove('active')); el.classList.add('active'); }
function setAmount(a,el){ amount=a; $('amount').value=''; document.querySelectorAll('#amts .amt').forEach(x=>x.classList.remove('active')); el.classList.add('active'); updEst(); }
function updEst(){ $('est').textContent = amount>0 ? ('≈ '+(amount/price).toFixed(2)+' kWh at '+money(price)+'/kWh') : ''; }

async function pay(){
  $('err').classList.add('hide');
  if(connectorId===null) return showErr('Please choose a connector.');
  const phone=$('phone').value.replace(/\\D/g,'');
  if(phone.length<10) return showErr('Enter a valid 10-digit mobile number.');
  if(!(amount>=10)) return showErr('Minimum amount is ₹10.');
  $('pay').disabled=true; $('pay').textContent='Please wait…';
  try{
    const r = await fetch('/api/pay/checkout',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({stationId,phone,name:$('name').value,vehicle:$('vehicle').value,amountInr:amount,connectorId})});
    const d = await r.json();
    if(!r.ok){ throw new Error(d.error||'Checkout failed'); }
    paymentId=d.paymentId;
    if(d.mode==='mock'){ await confirm({}); }
    else { openRazorpay(d); }
  }catch(e){ showErr(e.message); $('pay').disabled=false; $('pay').textContent='Pay & start charging'; }
}

function openRazorpay(d){
  const rz = new Razorpay({
    key:d.keyId, order_id:d.orderId, amount:d.amountPaise, currency:'INR',
    name:'Zerovolt', description:station.name,
    prefill:{ contact:d.phone, name:d.name },
    theme:{ color:'#16a34a' },
    handler: (resp)=> confirm(resp),
    modal:{ ondismiss:()=>{ $('pay').disabled=false; $('pay').textContent='Pay & start charging'; } }
  });
  rz.open();
}

async function confirm(resp){
  $('form').classList.add('hide'); $('waiting').classList.remove('hide');
  const r = await fetch('/api/pay/confirm',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({paymentId, razorpay_payment_id:resp.razorpay_payment_id, razorpay_order_id:resp.razorpay_order_id, razorpay_signature:resp.razorpay_signature})});
  const d = await r.json();
  if(!r.ok){ $('waiting').classList.add('hide'); $('form').classList.remove('hide'); showErr(d.error||'Payment failed'); $('pay').disabled=false; $('pay').textContent='Pay & start charging'; return; }
  if(d.started===false){ $('waitMsg').textContent = d.reason==='charger_offline' ? 'Payment received, but the charger is offline. Please contact support for a refund.' : 'Payment received. Waiting for the charger…'; }
  poll();
}

async function stopCharging(){
  if(!confirmStop()) return;
  $('stopBtn').disabled=true; $('stopBtn').textContent='Stopping…';
  try{
    const r=await fetch('/api/pay/stop/'+paymentId,{method:'POST'});
    const d=await r.json();
    if(!r.ok) throw new Error(d.error||'Could not stop');
  }catch(e){ $('stopBtn').disabled=false; $('stopBtn').textContent='Stop charging'; showErr(e.message); }
}
// Native confirm() is blocked in this environment note — use a lightweight inline guard.
let stopArmed=false;
function confirmStop(){
  if(stopArmed) return true;
  stopArmed=true; $('stopBtn').textContent='Tap again to confirm stop';
  setTimeout(()=>{ if(!$('done').classList.contains('hide')) return; stopArmed=false; if($('stopBtn')) { $('stopBtn').textContent='Stop charging'; } }, 3000);
  return false;
}

async function poll(){
  const r = await fetch('/api/pay/status/'+paymentId); const d = await r.json();
  if(d.status==='charging'){
    $('waiting').classList.add('hide'); $('charging').classList.remove('hide');
    $('cKwh').textContent=Number(d.energyKwh||0).toFixed(2);
    $('cPaid').textContent=money(d.amountInr); $('cCost').textContent=money(d.cost);
    $('cBudget').textContent=Number(d.energyBudgetKwh).toFixed(2)+' kWh';
    if(!$('stopBtn').dataset.wired){ $('stopBtn').dataset.wired='1'; $('stopBtn').onclick=stopCharging; }
  } else if(d.status==='completed'){
    $('charging').classList.add('hide'); $('waiting').classList.add('hide'); $('done').classList.remove('hide');
    $('dKwh').textContent=Number(d.energyKwh).toFixed(2)+' kWh';
    $('dPaid').textContent=money(d.amountInr); $('dCost').textContent=money(d.cost); $('dRefund').textContent=money(d.refundInr);
    $('invBtn').href='/api/pay/invoice/'+paymentId+'?format=html';
    return;
  }
  setTimeout(poll, 2000);
}
load();
</script>
<script src="https://checkout.razorpay.com/v1/checkout.js"></script>
</body></html>`;
}
