import fs from 'fs'; import os from 'os'; import path from 'path';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'zv-qr-'));
process.env.DATA_DIR = tmp; process.env.PORT='4640';
process.env.ALLOW_MOCK_PAYMENTS='true';
delete process.env.RAZORPAY_KEY_ID; delete process.env.RAZORPAY_KEY_SECRET;
await import('../src/index.js');
await new Promise(r=>setTimeout(r,700));
const B='http://127.0.0.1:4640';
const { db, makeId } = await import('../src/db.js');
let pass=0,fail=0; const ck=(n,c)=>{c?(pass++,console.log('  ✓',n)):(fail++,console.log('  ✗',n));};

// Seed a station (not OCPP-connected → charging can't start → should auto-refund).
const station = db.insert('chargers',{ id:'chg_q', name:'QR Hub', address:'x', connector:'CCS2', powerKw:60, pricePerKwh:20, status:'available', stalls:2, ocppId:'CPQ', connectors:[{connectorId:1,type:'CCS2',powerKw:60},{connectorId:2,type:'CCS2',powerKw:60}] });
// Map a QR to connector 2.
const qr = db.insert('qrCodes',{ id:'zqr_1', razorpayQrId:'qr_live_abc', chargerId:'chg_q', connectorId:2, stationName:'QR Hub', imageUrl:null, mode:'mock', status:'active', createdAt:new Date().toISOString() });

const webhook = (body)=> fetch(B+'/api/pay/webhook',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
const credited = (qrId, payId, amountPaise, contact)=>({ event:'qr_code.credited', payload:{ qr_code:{entity:{ id:qrId, notes:{chargerId:'chg_q', connectorId:'2'} }}, payment:{entity:{ id:payId, amount:amountPaise, contact }} } });

console.log('1. qr_code.credited creates a QR payment on the right connector');
let r = await webhook(credited('qr_live_abc','pay_111',20000,'+919876500042')); ck('webhook 200', r.status===200);
await new Promise(r=>setTimeout(r,150));
const p1 = db.find('payments', p=>p.razorpayPaymentId==='pay_111');
ck('payment created', !!p1);
ck('source = qr', p1?.source==='qr');
ck('mapped to connector 2', p1?.connectorId===2);
ck('amount ₹200 captured', p1?.amountInr===200);
ck('energy budget = 200/20 = 10kWh', p1?.energyBudgetKwh===10);
ck('customer captured by phone', db.find('customers',c=>c.phone==='9876500042')!==undefined);

console.log('2. Charger unreachable → full auto-refund');
ck('payment refunded', p1?.status==='refunded');
ck('refund = full amount', p1?.refundInr===200);

console.log('3. Idempotent — duplicate webhook makes no second payment');
await webhook(credited('qr_live_abc','pay_111',20000,'+919876500042'));
await new Promise(r=>setTimeout(r,120));
ck('still exactly one payment for pay_111', db.filter('payments',p=>p.razorpayPaymentId==='pay_111').length===1);

console.log('4. notes fallback works when QR not in DB');
await webhook(credited('qr_unknown_xyz','pay_222',15000,'+918887776666'));
await new Promise(r=>setTimeout(r,120));
const p2 = db.find('payments', p=>p.razorpayPaymentId==='pay_222');
ck('payment created via notes', !!p2 && p2.connectorId===2 && p2.amountInr===150);

console.log('5. Public QR image endpoint renders (mock placeholder PNG)');
const img = await fetch(B+'/api/qr/zqr_1/image.png');
ck('image 200 + png', img.status===200 && (img.headers.get('content-type')||'').includes('png'));

console.log('6. Generate endpoint requires auth');
const gen = await fetch(B+'/api/qr/generate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chargerId:'chg_q',connectorId:1})});
ck('generate unauth -> 401', gen.status===401);

console.log(`\n${pass} passed, ${fail} failed`);
fs.rmSync(tmp,{recursive:true,force:true}); process.exit(fail?1:0);
