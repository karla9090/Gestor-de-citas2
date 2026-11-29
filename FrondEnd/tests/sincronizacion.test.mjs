import test from "node:test";
import assert from "node:assert/strict";
import { addAccountChange, addRequest, localRequests, moveBooking, receipts, syncRequests } from "../src/pwa/reservas.js";

function setup(t, role, idempotent) {
  const stored = Object.create(null);
  const storage = Object.assign(stored, {
    getItem(key) { return this[key] ?? null; },
    setItem(key, value) { this[key] = value; },
    removeItem(key) { delete this[key]; },
  });
  const sent = [], accepted = new Map();
  let conflict = false;
  const fetch = async (path, options) => {
    if (path === "/api/auth/token") return Response.json({token:"local",supportsIdempotency:idempotent});
    if (path === "/api/auth/me") return Response.json({id:6,role});
    assert.equal(path, role === "Admin" ? "/api/admin/haircuts" : "/api/bookings");
    const key = options.headers["Idempotency-Key"];
    sent.push({key,body:JSON.parse(options.body)});
    if (conflict) return Response.json({message:"El horario está ocupado."},{status:409});
    if (!accepted.has(key)) {
      accepted.set(key,{id:101});
      throw new TypeError("Se perdió el recibo después de guardar.");
    }
    return Response.json(accepted.get(key));
  };
  for (const [key,value] of Object.entries({window:new EventTarget(),localStorage:storage,fetch,
    navigator:{onLine:true,locks:{request:(name,opts,fn)=>fn ? fn({name}) : opts({name})}}})) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{configurable:true,value});
    t.after(()=>descriptor ? Object.defineProperty(globalThis,key,descriptor) : delete globalThis[key]);
  }
  return {sent,accepted,setConflict(value){conflict=value;}};
}

for (const idempotent of [true,false]) {
  test("Alta de catálogo con respuesta perdida, idempotencia " + idempotent, async t => {
    const {sent,accepted} = setup(t,"Admin",idempotent);
    await addAccountChange(6,"createCut","borrador",null,{name:"Clásico",description:"Prueba",active:true},"Crear clásico","Admin");
    await syncRequests(6,"Admin");
    assert.equal(localRequests(6,"Admin")[0].state,"revisar");
    await syncRequests(6,"Admin");
    assert.equal(accepted.size,1);
    assert.equal(sent.length,idempotent ? 2 : 1);
    if (idempotent) {
      assert.ok(sent[0].key);
      assert.equal(sent[0].key,sent[1].key);
      assert.equal(localRequests(6,"Admin").length,0);
      assert.equal(receipts(6,"Admin")[0].text,"Crear clásico · #101");
    } else assert.equal(localRequests(6,"Admin")[0].state,"revisar");
  });
}
for (const role of ["Client", "Barber"]) {
  test("Una reseña de " + role + " se reconoce después de perder su respuesta", async t => {
    setup(t, role, false);
    const user = {id: 6, role};
    localStorage.setItem("entrecortes:cliente", JSON.stringify(user));
    const review = {id: 71, rating: 4, comment: "Buena atención"};
    const path = role === "Client" ? "/api/shops/2/reviews" : "/api/manage/shops/2/customers/9/reviews";
    let posts = 0;
    t.mock.method(globalThis, "fetch", async url => {
      if (url === "/api/auth/me") return Response.json(user);
      if (url === "/api/auth/token") return Response.json({token: "prueba"});
      if (url === "/api/reviews") { posts++; throw new TypeError("Se perdió la respuesta"); }
      if (url === "/api/bookings") return Response.json([{
        id: 10, shopId: 2, customerId: 9, clientReviewId: 71, shopReviewId: 71,
      }]);
      assert.equal(url, path + "?page=1");
      return Response.json({items: [review], count: 1, pageSize: 20});
    });
    navigator.onLine = false;
    const change = () => addAccountChange(6, "review", 10, null,
      {bookingId: 10, rating: 4, comment: review.comment}, "Reseña", role);
    await change();
    await assert.rejects(change(), /ya guardaste/);
    await syncRequests(6, role);
    assert.equal(posts, 0);
    navigator.onLine = true;
    await syncRequests(6, role);
    assert.equal(localRequests(6, role)[0].state, "revisar");
    await syncRequests(6, role);
    assert.equal(posts, 1);
    assert.equal(localRequests(6, role).length, 0);
    assert.equal(receipts(6, role)[0].kind, "review");
  });
}

test("Cambiar un horario ocupado conserva los productos en una sola solicitud", async t => {
  const api = setup(t,"Client",true);
  api.setConflict(true);
  const body={offeringId:7,start:"2030-03-01T10:00:00Z",items:[{productId:9,quantity:2}]};
  await addRequest(6,body,"Servicio","UTC");
  await syncRequests(6,"Client");
  const [rejected]=localRequests(6);
  assert.equal(rejected.state,"rechazada");
  await moveBooking(rejected,"2030-03-01T10:30:00Z");
  const [moved]=localRequests(6);
  assert.equal(localRequests(6).length,1);
  assert.equal(rejected.key,moved.key);
  assert.notEqual(rejected.opId,moved.opId);
  assert.deepEqual(moved.body.items,body.items);
  await assert.rejects(addRequest(6,moved.body,"Duplicada","UTC"),/Ya hay/);
});