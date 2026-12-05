// Self-contained charger-side KIOSK page, served at /kiosk?station=<id>&token=<t>.
//
// This is the driver app's UPI "scan → pay → charge" flow, but bound to ONE charger and
// driven entirely from a tablet fixed to the hardware. The customer needs no phone app and
// no web session of their own — they only scan an on-screen dynamic UPI QR to pay. Payment
// is confirmed server-to-server by the Razorpay webhook (qr_code.credited), which then
// RemoteStarts the charger, caps the session to the prepaid budget, and refunds the unused
// balance — all through the existing pipeline.
//
// NOTE: the inline browser script deliberately avoids backticks and ${} so it can live
// inside this server-side template string without being interpolated at render time.
export function kioskPageHtml() {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no"/>
<title>Zerovolt — Charge here</title>
<style>
  * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; user-select: none; }
  html, body { height: 100%; }
  body { margin:0; font-family:'Inter',system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;
    background:#0b1220; color:#e8eef7; overflow:hidden; }
  #app { height:100vh; display:flex; flex-direction:column; }
  .screen { flex:1; display:none; flex-direction:column; padding:5vh 6vw; }
  .screen.on { display:flex; }
  .top { display:flex; align-items:center; justify-content:space-between; }
  .brand { display:flex; align-items:center; gap:10px; font-weight:800; font-size:26px; letter-spacing:-.03em; }
  .brand .z { width:44px;height:44px;border-radius:12px;background:linear-gradient(140deg,#16a34a,#0f7a37);
    display:flex;align-items:center;justify-content:center;font-size:24px; }
  .pill { display:inline-flex; align-items:center; gap:8px; font-size:15px; font-weight:700; padding:8px 16px; border-radius:999px; }
  .pill .dot { width:9px;height:9px;border-radius:50%; }
  .on-pill { background:rgba(22,163,74,.18); color:#4ade80; } .on-pill .dot{ background:#4ade80; }
  .off-pill { background:rgba(220,38,38,.18); color:#f87171; } .off-pill .dot{ background:#f87171; }
  .center { flex:1; display:flex; flex-direction:column; align-items:center; justify-content:center; text-align:center; gap:18px; }
  .station { font-size:24px; font-weight:700; color:#cbd5e1; }
  .addr { font-size:16px; color:#7c8aa0; margin-top:-10px; }
  .tariff { font-size:19px; color:#93a3b8; }
  .bighint { font-size:64px; font-weight:800; letter-spacing:-.04em; line-height:1.05; }
  .tap { margin-top:8px; font-size:22px; color:#9fb0c6; animation:pulse 1.8s ease-in-out infinite; }
  @keyframes pulse { 0%,100%{opacity:.5} 50%{opacity:1} }
  .ripple { width:120px;height:120px;border-radius:50%;background:rgba(22,163,74,.14);
    display:flex;align-items:center;justify-content:center;font-size:56px;margin-bottom:6px;
    box-shadow:0 0 0 0 rgba(22,163,74,.5); animation:ring 2s infinite; }
  @keyframes ring { 0%{box-shadow:0 0 0 0 rgba(22,163,74,.4)} 70%{box-shadow:0 0 0 40px rgba(22,163,74,0)} 100%{box-shadow:0 0 0 0 rgba(22,163,74,0)} }
  h2.title { font-size:30px; margin:14px 0 2px; font-weight:800; }
  .sub { color:#8b9ab0; font-size:16px; margin:0 0 18px; }
  .chips { display:flex; flex-wrap:wrap; gap:12px; }
  .chip { padding:16px 22px; border:2px solid #24324a; border-radius:16px; background:#111b2e;
    font-size:20px; font-weight:700; color:#dbe4f0; }
  .chip.active { border-color:#16a34a; background:rgba(22,163,74,.15); color:#4ade80; }
  .chip.dim { opacity:.4; }
  .amts { display:grid; grid-template-columns:repeat(4,1fr); gap:14px; margin-top:10px; }
  .amt { padding:26px 0; border:2px solid #24324a; border-radius:18px; background:#111b2e;
    font-size:30px; font-weight:800; text-align:center; color:#e8eef7; }
  .amt.active { border-color:#16a34a; background:rgba(22,163,74,.16); color:#4ade80; }
  .est { margin-top:16px; font-size:18px; color:#4ade80; font-weight:700; text-align:center; }
  .keypad { display:grid; grid-template-columns:repeat(3,1fr); gap:12px; max-width:420px; margin:0 auto; }
  .key { padding:22px 0; border:2px solid #24324a; border-radius:16px; background:#111b2e;
    font-size:28px; font-weight:800; text-align:center; color:#e8eef7; }
  .display { text-align:center; font-size:40px; font-weight:800; letter-spacing:2px; margin:6px 0 16px; min-height:48px; }
  .display .ph { color:#4b5a72; letter-spacing:1px; font-size:26px; font-weight:600; }
  .row-btns { display:flex; gap:14px; margin-top:auto; padding-top:22px; }
  .btn { flex:1; padding:24px; border:none; border-radius:18px; font-size:24px; font-weight:800; color:#fff; background:#16a34a; }
  .btn.ghost { background:#1a2740; color:#cbd5e1; }
  .btn.stop { background:#dc2626; }
  .btn:disabled { opacity:.4; }
  .btn.grow { flex:2; }
  .qrbox { background:#fff; border-radius:24px; padding:22px; width:min(46vh,420px); }
  .qrbox img { width:100%; display:block; border-radius:8px; }
  .qrcap { text-align:center; color:#0b1220; font-weight:800; font-size:18px; margin-top:12px; }
  .payamt { font-size:44px; font-weight:800; text-align:center; margin-bottom:6px; }
  .waiting { display:flex; align-items:center; gap:12px; justify-content:center; color:#9fb0c6; font-size:18px; margin-top:18px; }
  .spin { width:26px;height:26px;border:3px solid #24324a;border-top-color:#16a34a;border-radius:50%;animation:s .8s linear infinite; }
  @keyframes s { to { transform:rotate(360deg);} }
  .gauge { text-align:center; }
  .kwh { font-size:96px; font-weight:800; letter-spacing:-.04em; line-height:1; }
  .kwh small { font-size:34px; color:#8b9ab0; font-weight:700; }
  .meta { display:grid; grid-template-columns:repeat(3,1fr); gap:16px; margin:26px 0; }
  .tile { background:#111b2e; border:1px solid #1f2c44; border-radius:16px; padding:18px; text-align:center; }
  .tile .k { color:#8b9ab0; font-size:15px; } .tile .v { font-size:28px; font-weight:800; margin-top:4px; }
  .bar { height:16px; background:#1a2740; border-radius:999px; overflow:hidden; }
  .bar > i { display:block; height:100%; background:linear-gradient(90deg,#16a34a,#4ade80); width:0; transition:width .6s; }
  .check { width:96px;height:96px;border-radius:50%;background:#16a34a;color:#fff;font-size:52px;
    display:flex;align-items:center;justify-content:center;margin:0 auto 8px; }
  .err { background:rgba(220,38,38,.15); color:#f87171; border-radius:14px; padding:16px 18px; font-size:17px; font-weight:600; margin-top:14px; text-align:center; }
  .devbtn { margin-top:16px; background:#334155; }
  .link { color:#8b9ab0; font-size:16px; text-decoration:underline; background:none; border:none; padding:14px; }
</style>
</head>
<body>
<div id="app">
  <!-- IDLE / attract -->
  <section class="screen on" id="s-idle">
    <div class="top">
      <div class="brand"><span class="z">⚡</span> Zerovolt</div>
      <span class="pill off-pill" id="idle-status"><span class="dot"></span> …</span>
    </div>
    <div class="center" id="idle-tap">
      <div class="ripple">⚡</div>
      <div class="bighint">Charge your EV</div>
      <div class="station" id="idle-name">—</div>
      <div class="addr" id="idle-addr"></div>
      <div class="tariff" id="idle-tariff"></div>
      <div class="tap">Touch anywhere to start</div>
    </div>
  </section>

  <!-- SETUP: connector + amount (+ phone) -->
  <section class="screen" id="s-setup">
    <div class="top">
      <div class="brand"><span class="z">⚡</span> Zerovolt</div>
      <button class="link" id="setup-cancel">Cancel</button>
    </div>
    <h2 class="title" id="setup-title">How much do you want to charge?</h2>
    <p class="sub" id="setup-sub"></p>
    <div id="conn-wrap" style="margin-bottom:18px;">
      <p class="sub" style="margin-bottom:8px">Choose a connector</p>
      <div class="chips" id="conn-chips"></div>
    </div>
    <div class="amts" id="amt-grid"></div>
    <div class="est" id="est"></div>
    <div class="row-btns">
      <button class="btn ghost" id="amt-custom">Enter amount</button>
      <button class="btn grow" id="to-pay" disabled>Continue</button>
    </div>
  </section>

  <!-- PHONE keypad (optional) -->
  <section class="screen" id="s-phone">
    <div class="top">
      <div class="brand"><span class="z">⚡</span> Zerovolt</div>
      <button class="link" id="phone-cancel">Cancel</button>
    </div>
    <h2 class="title">Your mobile number</h2>
    <p class="sub">For your receipt. We'll send charging updates here.</p>
    <div class="display" id="phone-disp"><span class="ph">Enter 10-digit number</span></div>
    <div class="keypad" id="phone-pad"></div>
    <div class="row-btns">
      <button class="btn grow" id="phone-next" disabled>Show payment QR</button>
    </div>
  </section>

  <!-- PAY: dynamic UPI QR -->
  <section class="screen" id="s-pay">
    <div class="top">
      <div class="brand"><span class="z">⚡</span> Zerovolt</div>
      <button class="link" id="pay-cancel">Cancel</button>
    </div>
    <div class="center">
      <div class="payamt" id="pay-amt">₹0</div>
      <p class="sub" style="margin:0">Scan with any UPI app — GPay, PhonePe, Paytm, BHIM</p>
      <div class="qrbox" id="qr-wrap">
        <img id="qr-img" alt="UPI QR" />
        <div class="qrcap">Scan &amp; pay to start charging</div>
      </div>
      <div class="waiting"><span class="spin"></span> Waiting for payment…</div>
      <button class="btn devbtn" id="mock-pay" style="display:none">Simulate payment (dev)</button>
      <div class="err" id="pay-err" style="display:none"></div>
    </div>
  </section>

  <!-- LIVE session -->
  <section class="screen" id="s-live">
    <div class="top">
      <div class="brand"><span class="z">⚡</span> Charging</div>
      <span class="pill on-pill"><span class="dot"></span> Live</span>
    </div>
    <div class="center">
      <div class="gauge"><div class="kwh"><span id="live-kwh">0.00</span><small> kWh</small></div></div>
      <div style="width:min(70vw,620px)">
        <div class="bar"><i id="live-bar"></i></div>
      </div>
      <div class="meta" style="width:min(70vw,620px)">
        <div class="tile"><div class="k">Spent</div><div class="v" id="live-cost">₹0</div></div>
        <div class="tile"><div class="k">Budget</div><div class="v" id="live-budget">₹0</div></div>
        <div class="tile"><div class="k">Elapsed</div><div class="v" id="live-time">0:00</div></div>
      </div>
      <p class="sub" id="live-note">Charging will stop automatically when your balance is used up.</p>
    </div>
    <div class="row-btns"><button class="btn stop" id="stop-btn">Stop charging</button></div>
  </section>

  <!-- RECEIPT -->
  <section class="screen" id="s-done">
    <div class="center">
      <div class="check">✓</div>
      <h2 class="title" style="margin:0">Charging complete</h2>
      <div class="meta" style="width:min(70vw,620px)">
        <div class="tile"><div class="k">Energy</div><div class="v" id="done-kwh">0 kWh</div></div>
        <div class="tile"><div class="k">Charged</div><div class="v" id="done-charged">₹0</div></div>
        <div class="tile"><div class="k">Refund</div><div class="v" id="done-refund">₹0</div></div>
      </div>
      <p class="sub" id="done-note">Unused balance is refunded to your UPI account automatically.</p>
      <div class="waiting" id="done-reset">Returning to start…</div>
    </div>
    <div class="row-btns"><button class="btn grow" id="done-again">Start a new charge</button></div>
  </section>

  <!-- ERROR / not linked -->
  <section class="screen" id="s-fatal">
    <div class="center">
      <div class="bighint" style="font-size:44px">Kiosk not linked</div>
      <p class="sub" id="fatal-msg">This tablet isn't connected to a charger yet.</p>
    </div>
  </section>
</div>

<script>
(function(){
  var P = new URLSearchParams(location.search);
  var STATION = P.get('station'); var TOKEN = P.get('token');
  var cfg = null;              // config from server
  var sel = { connectorId:null, amount:null, phone:'' };
  var payId = null;            // current payment id
  var pollTimer = null, liveStart = 0, idleTimer = null;

  function $(id){ return document.getElementById(id); }
  function show(id){
    var els = document.querySelectorAll('.screen');
    for (var i=0;i<els.length;i++) els[i].classList.remove('on');
    $(id).classList.add('on');
  }
  function money(n){ return '\u20B9' + (Math.round((Number(n)||0)*100)/100).toFixed(2).replace(/\\.00$/,''); }
  function api(path, opts){
    return fetch('/api'+path, opts||{}).then(function(r){
      return r.json().catch(function(){return {};}).then(function(d){
        if(!r.ok) throw new Error(d.error||('Request failed ('+r.status+')'));
        return d;
      });
    });
  }
  function armIdleReset(ms){ clearTimeout(idleTimer); idleTimer = setTimeout(resetToIdle, ms||90000); }
  function clearIdleReset(){ clearTimeout(idleTimer); }

  // ---- load config ---------------------------------------------------------
  function loadConfig(){
    if(!STATION || !TOKEN){ fatal('This tablet isn\\'t connected to a charger yet.'); return; }
    api('/kiosk/config?station='+encodeURIComponent(STATION)+'&token='+encodeURIComponent(TOKEN))
      .then(function(d){ cfg = d; renderIdle(); })
      .catch(function(e){ fatal(e.message); });
  }
  function fatal(msg){ $('fatal-msg').textContent = msg; show('s-fatal'); }

  function renderIdle(){
    $('idle-name').textContent = cfg.station.name;
    $('idle-addr').textContent = cfg.station.address || '';
    $('idle-tariff').textContent = money(cfg.station.pricePerKwh) + ' / kWh';
    var online = cfg.chargerOnline;
    var s = $('idle-status');
    s.className = 'pill ' + (online ? 'on-pill' : 'off-pill');
    s.innerHTML = '<span class="dot"></span> ' + (online ? 'Ready' : 'Charger offline');
    show('s-idle');
  }

  // ---- setup ---------------------------------------------------------------
  function openSetup(){
    if(!cfg) return;
    if(!cfg.chargerOnline){ return; } // stay idle if charger is offline
    sel = { connectorId:null, amount:null, phone:'' };
    // connectors
    var conns = cfg.connectors || [];
    var wrap = $('conn-wrap');
    if(conns.length > 1){
      wrap.style.display = 'block';
      var html = '';
      for(var i=0;i<conns.length;i++){
        var c = conns[i];
        var ready = (c.status==='Available'||c.status==='Preparing');
        html += '<div class="chip'+(ready?'':' dim')+'" data-conn="'+c.connectorId+'">'
          + '#'+c.connectorId+' \u00B7 '+c.type+(ready?'':' ('+c.status+')')+'</div>';
      }
      $('conn-chips').innerHTML = html;
      var chips = $('conn-chips').querySelectorAll('.chip');
      for(var j=0;j<chips.length;j++){
        chips[j].addEventListener('click', function(){
          sel.connectorId = Number(this.getAttribute('data-conn'));
          var all = $('conn-chips').querySelectorAll('.chip');
          for(var k=0;k<all.length;k++) all[k].classList.remove('active');
          this.classList.add('active');
          refreshContinue();
        });
      }
    } else {
      wrap.style.display = 'none';
      sel.connectorId = conns.length ? conns[0].connectorId : 1;
    }
    // amounts
    var amts = cfg.suggestedAmounts || [100,200,300,500];
    var g = '';
    for(var a=0;a<amts.length;a++) g += '<div class="amt" data-amt="'+amts[a]+'">\u20B9'+amts[a]+'</div>';
    $('amt-grid').innerHTML = g;
    var cells = $('amt-grid').querySelectorAll('.amt');
    for(var m=0;m<cells.length;m++){
      cells[m].addEventListener('click', function(){
        sel.amount = Number(this.getAttribute('data-amt'));
        var all = $('amt-grid').querySelectorAll('.amt');
        for(var n=0;n<all.length;n++) all[n].classList.remove('active');
        this.classList.add('active');
        updateEst(); refreshContinue();
      });
    }
    $('est').textContent = '';
    $('to-pay').disabled = true;
    show('s-setup');
    armIdleReset();
  }
  function updateEst(){
    if(sel.amount && cfg){
      var kwh = sel.amount / cfg.station.pricePerKwh;
      $('est').textContent = '\u2248 ' + (Math.round(kwh*100)/100) + ' kWh at ' + money(cfg.station.pricePerKwh) + '/kWh';
    } else $('est').textContent = '';
  }
  function refreshContinue(){
    var ok = sel.amount && (sel.connectorId!=null);
    $('to-pay').disabled = !ok;
    armIdleReset();
  }

  // custom amount uses the phone keypad screen in "amount" mode
  var padMode = 'phone';
  function buildPad(padId, onKey){
    var keys = ['1','2','3','4','5','6','7','8','9','clear','0','back'];
    var html='';
    for(var i=0;i<keys.length;i++){
      var k=keys[i];
      var label = k==='clear'?'C':(k==='back'?'\u232B':k);
      html += '<div class="key" data-k="'+k+'">'+label+'</div>';
    }
    $(padId).innerHTML = html;
    var els = $(padId).querySelectorAll('.key');
    for(var j=0;j<els.length;j++) els[j].addEventListener('click', function(){ onKey(this.getAttribute('data-k')); armIdleReset(); });
  }

  function openCustomAmount(){
    padMode = 'amount'; sel._buf = '';
    $('s-phone').querySelector('.title').textContent = 'Enter amount (\u20B9)';
    $('s-phone').querySelector('.sub').textContent = 'Minimum \u20B9' + (cfg.minAmount||10);
    $('phone-disp').innerHTML = '<span class="ph">\u20B90</span>';
    $('phone-next').textContent = 'Continue';
    $('phone-next').disabled = true;
    show('s-phone'); armIdleReset();
  }
  function openPhone(){
    padMode = 'phone'; sel.phone = '';
    $('s-phone').querySelector('.title').textContent = 'Your mobile number';
    $('s-phone').querySelector('.sub').textContent = 'For your receipt and charging updates.';
    $('phone-disp').innerHTML = '<span class="ph">Enter 10-digit number</span>';
    $('phone-next').textContent = 'Show payment QR';
    $('phone-next').disabled = true;
    show('s-phone'); armIdleReset();
  }
  function onPadKey(k){
    var buf = (padMode==='phone') ? sel.phone : (sel._buf||'');
    if(k==='back') buf = buf.slice(0,-1);
    else if(k==='clear') buf = '';
    else if(buf.length < (padMode==='phone'?10:6)) buf += k;
    if(padMode==='phone'){
      sel.phone = buf;
      $('phone-disp').innerHTML = buf ? buf.replace(/(\\d{5})(\\d+)/,'$1 $2') : '<span class="ph">Enter 10-digit number</span>';
      $('phone-next').disabled = buf.length !== 10;
    } else {
      sel._buf = buf;
      $('phone-disp').innerHTML = buf ? ('\u20B9'+buf) : '<span class="ph">\u20B90</span>';
      $('phone-next').disabled = !(Number(buf) >= (cfg.minAmount||10));
    }
  }
  function padNext(){
    if(padMode==='amount'){
      sel.amount = Number(sel._buf);
      // reflect on the grid + continue to phone-or-pay
      var all = $('amt-grid').querySelectorAll('.amt');
      for(var n=0;n<all.length;n++) all[n].classList.remove('active');
      updateEst();
      proceedFromAmount();
    } else {
      startPayment();
    }
  }

  function proceedFromAmount(){
    if(cfg.requirePhone) openPhone();
    else startPayment();
  }

  // ---- payment -------------------------------------------------------------
  function startPayment(){
    clearIdleReset();
    show('s-pay');
    $('pay-amt').textContent = '\u20B9' + sel.amount;
    $('pay-err').style.display='none';
    $('qr-wrap').style.display='none';
    $('mock-pay').style.display='none';
    api('/kiosk/checkout', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ station:STATION, token:TOKEN, connectorId:sel.connectorId, amountInr:sel.amount, phone:sel.phone })
    }).then(function(d){
      payId = d.paymentId;
      if(d.qrImageUrl){
        $('qr-img').src = d.qrImageUrl;
        $('qr-wrap').style.display='block';
      } else if(d.mock){
        // dev mode: no real QR — offer a simulate button
        $('qr-wrap').style.display='none';
        $('mock-pay').style.display='inline-block';
      }
      pollStatus();
    }).catch(function(e){
      $('pay-err').textContent = e.message; $('pay-err').style.display='block';
      setTimeout(resetToIdle, 6000);
    });
  }

  function pollStatus(){
    clearTimeout(pollTimer);
    if(!payId) return;
    api('/pay/status/'+payId).then(function(s){
      if(s.status==='charging' || s.status==='paid'){ goLive(s); return; }
      if(s.status==='completed'){ goDone(s); return; }
      if(s.status==='failed'){ $('pay-err').textContent = s.note||'Payment or start failed. Please try again.'; $('pay-err').style.display='block'; setTimeout(resetToIdle, 6000); return; }
      pollTimer = setTimeout(pollStatus, 2000);
    }).catch(function(){ pollTimer = setTimeout(pollStatus, 2500); });
  }

  function goLive(s){
    if($('s-live').classList.contains('on')) { updateLive(s); }
    else { liveStart = Date.now(); show('s-live'); $('live-budget').textContent = money(sel.amount); }
    updateLive(s);
    clearTimeout(pollTimer);
    pollTimer = setTimeout(function pl(){
      api('/pay/status/'+payId).then(function(x){
        if(x.status==='completed'){ goDone(x); return; }
        updateLive(x); pollTimer = setTimeout(pl, 2000);
      }).catch(function(){ pollTimer = setTimeout(pl, 2500); });
    }, 2000);
  }
  function updateLive(s){
    $('live-kwh').textContent = (Number(s.energyKwh)||0).toFixed(2);
    $('live-cost').textContent = money(s.cost);
    var pct = sel.amount ? Math.min(100, (Number(s.cost)||0)/sel.amount*100) : 0;
    $('live-bar').style.width = pct + '%';
    var secs = Math.floor((Date.now()-liveStart)/1000);
    $('live-time').textContent = Math.floor(secs/60)+':'+('0'+(secs%60)).slice(-2);
  }

  function goDone(s){
    clearTimeout(pollTimer);
    $('done-kwh').textContent = (Number(s.energyKwh)||0).toFixed(2)+' kWh';
    $('done-charged').textContent = money(s.cost);
    $('done-refund').textContent = money(s.refundInr);
    if((Number(s.refundInr)||0) <= 0) $('done-note').textContent = 'Thank you for charging with Zerovolt.';
    show('s-done');
    armIdleReset(25000);
  }

  function stopCharging(){
    $('stop-btn').disabled = true; $('stop-btn').textContent = 'Stopping…';
    api('/pay/stop/'+payId, { method:'POST' }).catch(function(){}).then(function(){
      $('stop-btn').disabled = false; $('stop-btn').textContent = 'Stop charging';
    });
  }

  function resetToIdle(){
    clearTimeout(pollTimer); clearIdleReset();
    // best-effort: release an unpaid QR if the customer walked away on the pay screen
    if(payId && $('s-pay').classList.contains('on')){
      api('/kiosk/cancel/'+payId, { method:'POST' }).catch(function(){});
    }
    payId = null; sel = { connectorId:null, amount:null, phone:'' };
    if(cfg) renderIdle(); else loadConfig();
  }

  // ---- wire up -------------------------------------------------------------
  $('idle-tap').addEventListener('click', openSetup);
  $('setup-cancel').addEventListener('click', resetToIdle);
  $('amt-custom').addEventListener('click', openCustomAmount);
  $('to-pay').addEventListener('click', proceedFromAmount);
  $('phone-cancel').addEventListener('click', resetToIdle);
  $('phone-next').addEventListener('click', padNext);
  $('pay-cancel').addEventListener('click', resetToIdle);
  $('mock-pay').addEventListener('click', function(){ api('/kiosk/mock-pay/'+payId, { method:'POST' }).catch(function(){}); });
  $('stop-btn').addEventListener('click', stopCharging);
  $('done-again').addEventListener('click', resetToIdle);
  buildPad('phone-pad', onPadKey);

  loadConfig();
  // refresh idle "online" status periodically while attract screen is up
  setInterval(function(){ if($('s-idle').classList.contains('on') && STATION && TOKEN){
    api('/kiosk/config?station='+encodeURIComponent(STATION)+'&token='+encodeURIComponent(TOKEN))
      .then(function(d){ cfg=d; renderIdle(); }).catch(function(){});
  }}, 15000);
})();
</script>
</body>
</html>`;
}
