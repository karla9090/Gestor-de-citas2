import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, money, dateLabel } from "../api";
import { addManagementChange, agendaEvent, localRequests, watchQueue } from "../pwa/reservas";
import { accountList, accountSnapshot, profileFields } from "../pwa/cuentas";
import ShopPhoto from "../pwa/ShopPhoto";
import { emptyTeam, managementRoute, managementView, serverId } from "../pwa/gestion";
import Field from "../components/Field";
import ReviewList from "../components/ReviewList";
import Bookings from "./Bookings";
import LocationMap from "../maps/LocationMap";
import { validCoordinates } from "../maps/mapRegion";

const initialShop = {
  name: "",
  description: "",
  address: "",
  phone: "",
  latitude: null,
  longitude: null,
  timeZone: "America/Merida",
};

function Manage({ open, notify, owner, selectedShop, onSaved, onAddBranch, onChooseBranches }) {
  const [shopRows, setShopRows] = useState([]);
  const [choice, setSelected] = useState(() => (selectedShop ? String(selectedShop.id) : ""));
  const selected = choice ? String(serverId(owner, Number(choice))) : "";
  const [edit, setEdit] = useState(null);
  const [details, setDetails] = useState(null);
  const [rows, setRows] = useState(() => localRequests(owner, "Barber"));
  const [cuts, setCuts] = useState([]);
  const [employee, setBarberId] = useState("");
  const barberId = employee ? String(serverId(owner, Number(employee))) : "";
  const [tab, setTab] = useState(() => (selectedShop ? "team" : "profile"));
  const [busy, setBusy] = useState(false);

  const goToNextTab = useCallback(
    (currentTab, shopIdValue = selected) => {
      const order = [
        "profile",
        "team",
        "products",
        ...(Number(shopIdValue) > 0 ? ["reviews"] : []),
      ];
      const index = order.indexOf(currentTab);
      if (index !== -1 && index < order.length - 1) {
        setTab(order[index + 1]);
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    },
    [selected]
  );

  useEffect(() => watchQueue(() => setRows(localRequests(owner, "Barber"))), [owner]);
  useEffect(() => {
    let version = 0;
    async function load() {
      const turn = ++version;
      try {
        const [list, catalog] = await Promise.all([
          accountList(owner, "profile"),
          accountList(owner, "catalog"),
        ]);
        if (version !== turn) return;
        setShopRows(list);
        setCuts(catalog);
      } catch (error) {
        if (version === turn) notify(error.message);
      }
    }
    load();
    const unlisten = listenForRefresh(owner, load);
    return () => {
      ++version;
      unlisten();
    };
  }, [owner, notify]);

  useEffect(() => {
    if (Number(selected) <= 0) return;
    let version = 0;
    async function load() {
      const turn = ++version;
      try {
        const [team, photos] = await Promise.all([
          accountList(owner, "team:" + selected),
          accountList(owner, "photos:" + selected),
        ]);
        if (turn === version) setDetails({ id: selected, team, photos });
      } catch (error) {
        if (turn === version) notify(error.message);
      }
    }
    load();
    const unlisten = listenForRefresh(owner, load);
    return () => {
      ++version;
      unlisten();
    };
  }, [owner, selected, notify]);

  const data = details?.id === selected ? details : null;
  const teamBase =
    data?.team ||
    (Number(selected) < 0 ? emptyTeam() : accountSnapshot(owner, "team:" + selected, "Barber"));
  const photosBase =
    data?.photos || accountSnapshot(owner, "photos:" + selected, "Barber") || [];
  const view = managementView(owner, selected, shopRows, teamBase, photosBase, rows);
  const { shops, team, photos } = view;
  const saved = shops.find((s) => s.id === Number(selected)) || selectedShop || initialShop;
  const shop = edit?.value || saved;

  function setShop(value) {
    setEdit({ base: edit?.base || profileFields(saved), value });
  }

  const savedShopRef = useRef(saved);
  useLayoutEffect(() => {
    savedShopRef.current = saved;
  }, [saved]);

  // Keep the GPS callback stable while the saved profile refreshes in the background.
  const setLocation = useCallback(
    (point) => {
      const initial = profileFields(savedShopRef.current);
      setEdit((previous) => ({
        base: previous?.base || initial,
        value: { ...(previous?.value || initial), ...point },
      }));
    },
    [savedShopRef]
  );

  function write(action, target, body) {
    if (!navigator.locks) {
      const { path, method } = managementRoute(action, Number(target));
      return api(path, { method, body });
    }
    return addManagementChange(
      owner,
      action,
      Number(selected),
      Number(target),
      body,
      view,
      action === "editShop" ? edit?.base : undefined
    );
  }

  async function action(fn) {
    setBusy(true);
    try {
      await fn();
      if (!navigator.locks) window.dispatchEvent(new Event(agendaEvent));
      if (!navigator.locks) notify("Cambios guardados.");
      return true;
    } catch (error) {
      notify(error.message);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function saveShop(e) {
    e.preventDefault();
    if (!validCoordinates(shop.latitude, shop.longitude)) {
      notify(
        "Selecciona la ubicación de la barbería en el mapa o usa la ubicación precisa del teléfono antes de guardar."
      );
      return;
    }
    if (
      selected &&
      JSON.stringify(profileFields(shop)) === JSON.stringify(edit?.base || profileFields(saved))
    ) {
      goToNextTab("profile", selected);
      return;
    }
    await action(async () => {
      const result = await write(
        selected ? "editShop" : "addShop",
        Number(selected),
        profileFields(shop)
      );
      const nextId = result?.id ? String(result.id) : selected;
      if (!selected && result?.id) setSelected(String(result.id));
      setEdit(null);
      if (result?.id || selected) await onSaved(result?.id || Number(selected));
      goToNextTab("profile", nextId);
    });
  }

  const barber = team?.barbers.find((b) => b.id === Number(barberId));

  return (
    <section>
      <p className="eyebrow">TU NEGOCIO, A TU MANERA</p>
      <div className="section-head">
        <h1>{selectedShop ? selectedShop.name : "Registrar barbería"}</h1>
        <div className="actions">
          <button className="outline" onClick={onChooseBranches}>
            Mis sucursales
          </button>
          {selected && (
            <button className="primary" onClick={onAddBranch}>
              Agregar nueva sucursal
            </button>
          )}
        </div>
        {selected && (
          <button className="outline" onClick={() => open(Number(selected))}>
            Ver perfil público ↗
          </button>
        )}
      </div>
      <div className="toolbar">
        <div className="tabs">
          {[
            ["profile", "Perfil y fotos"],
            ["team", "Barberos y horarios"],
            ["products", "Productos"],
            ...(Number(selected) > 0 ? [["reviews", "Reseñas y Calificaciones"]] : []),
          ].map(([key, label]) => (
            <button
              className={tab === key ? "active" : ""}
              key={key}
              onClick={() => setTab(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === "reviews" && Number(selected) > 0 && (
        <>
          <ReviewList
            owner={owner}
            role="Barber"
            endpoint={`/manage/shops/${selected}/reviews`}
            title="Reseñas recibidas"
          />
          <Bookings
            key={selected}
            user={{ id: owner, role: "Barber" }}
            shopId={Number(selected)}
            notify={notify}
            reviewsOnly
          />
        </>
      )}

      {tab === "profile" && (
        <div className="manage-columns">
          <form className="panel" onSubmit={saveShop}>
            <h2>{selected ? "Datos del establecimiento" : "Publica tu barbería"}</h2>
            {[
              ["name", "Nombre", 120],
              ["description", "Descripción", 2000],
              ["address", "Dirección completa", 500],
              ["phone", "Teléfono", 30],
              ["timeZone", "Zona horaria (IANA)", 100],
            ].map(([key, label, max]) => (
              <Field label={label} key={key}>
                <input
                  required
                  maxLength={max}
                  value={shop[key]}
                  onChange={(e) => setShop({ ...shop, [key]: e.target.value })}
                />
              </Field>
            ))}
            <LocationMap
              latitude={shop.latitude}
              longitude={shop.longitude}
              editable
              existing={Boolean(selected)}
              onChange={setLocation}
            />
            <p className="muted">
              Confirma el pin en el lugar exacto del local. Sus horarios usan la zona horaria
              indicada.
            </p>
            <button className="primary" disabled={busy}>
              {busy
                ? "Guardando…"
                : selected
                  ? "Guardar perfil y continuar →"
                  : "Registrar barbería"}
            </button>
          </form>

          <section className="panel">
            <h2>Fotografías del local</h2>
            <p className="muted">
              Opcionales. Añade fotos del exterior y del interior. JPEG, PNG o WebP; hasta 5 MB por
              foto.
            </p>
            {selected ? (
              <>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const form = e.currentTarget;
                    const body = new FormData(form);
                    action(async () => {
                      await write("addPhoto", selected, body);
                      form.reset();
                    });
                  }}
                >
                  <Field label="Tipo de fotografía">
                    <select name="kind">
                      <option>Exterior</option>
                      <option>Interior</option>
                    </select>
                  </Field>
                  <Field label="Fotografía">
                    <input
                      name="photo"
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      required
                    />
                  </Field>
                  <button className="outline" disabled={busy}>
                    Subir foto
                  </button>
                </form>
                <div className="gallery">
                  {photos.map((p) => (
                    <figure key={p.id}>
                      <ShopPhoto photo={p} owner={owner} />
                      <figcaption>
                        {p.kind}{" "}
                        <button
                          disabled={busy}
                          className="text-button"
                          onClick={() => action(() => write("deletePhoto", p.id))}
                        >
                          Quitar
                        </button>
                      </figcaption>
                    </figure>
                  ))}
                </div>
              </>
            ) : (
              <p>Primero registra la barbería.</p>
            )}
          </section>
        </div>
      )}

      {tab === "team" &&
        (!selected ? (
          <p className="empty">Registra primero tu barbería en Perfil y fotos.</p>
        ) : !team ? (
          <p className="empty">Cargando equipo…</p>
        ) : (
          <>
            <div className="manage-columns">
              <section className="panel">
                <h2>Tu equipo</h2>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const f = e.currentTarget;
                    const name = new FormData(f).get("name");
                    action(async () => {
                      const b = await write("addBarber", selected, { name, active: true });
                      setBarberId(String(b.id));
                      f.reset();
                    });
                  }}
                >
                  <Field label="Nombre del barbero">
                    <input name="name" required maxLength="120" />
                  </Field>
                  <button className="primary" disabled={busy}>
                    Añadir barbero
                  </button>
                </form>
                <Field label="Barbero a configurar">
                  <select value={barberId} onChange={(e) => setBarberId(e.target.value)}>
                    <option value="">Selecciona un barbero</option>
                    {team.barbers.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                        {b.active ? "" : " (inactivo)"}
                      </option>
                    ))}
                  </select>
                </Field>
                {barber && (
                  <form
                    key={barber.id}
                    onSubmit={(e) => {
                      e.preventDefault();
                      const f = new FormData(e.currentTarget);
                      action(() =>
                        write("editBarber", barber.id, {
                          name: f.get("name"),
                          active: f.get("active") === "on",
                        })
                      );
                    }}
                  >
                    <Field label="Nombre visible">
                      <input
                        name="name"
                        required
                        maxLength="120"
                        defaultValue={barber.name}
                      />
                    </Field>
                    <label className="checkbox">
                      <input
                        name="active"
                        type="checkbox"
                        defaultChecked={barber.active}
                      />{" "}
                      Disponible para nuevas reservas
                    </label>
                    <button disabled={busy} className="outline">
                      Guardar barbero
                    </button>
                  </form>
                )}
              </section>

              {barber ? (
                <section className="panel">
                  <h2>Cortes que realiza {barber.name}</h2>
                  <p className="muted">
                    Selecciona un corte compartido y define precio y duración. Guardar un corte
                    existente actualiza su oferta.
                  </p>
                  <form
                    key={barber.id}
                    onSubmit={(e) => {
                      e.preventDefault();
                      const f = new FormData(e.currentTarget);
                      action(() =>
                        write("service", barber.id, {
                          haircutId: Number(f.get("haircutId")),
                          price: Number(f.get("price")),
                          minutes: Number(f.get("minutes")),
                          active: true,
                        })
                      );
                    }}
                  >
                    <Field label="Corte del catálogo">
                      <select required name="haircutId">
                        {cuts.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <div className="form-row">
                      <Field label="Precio MXN">
                        <input
                          name="price"
                          type="number"
                          required
                          min="0"
                          max="9999999"
                          step="0.01"
                        />
                      </Field>
                      <Field label="Duración (minutos)">
                        <input
                          name="minutes"
                          type="number"
                          required
                          min="5"
                          max="480"
                          defaultValue="30"
                        />
                      </Field>
                    </div>
                    <button className="primary" disabled={busy}>
                      Guardar servicio
                    </button>
                  </form>
                  {team.offerings
                    .filter((o) => o.barberId === barber.id)
                    .map((o) => (
                      <div key={o.id} className="list-row">
                        <span>
                          {cuts.find((c) => c.id === o.haircutId)?.name || "Corte desactivado"}
                          <small>
                            {money(o.price)} · {o.minutes} min · {o.active ? "Activo" : "Inactivo"}
                          </small>
                        </span>
                        <button
                          disabled={busy}
                          className="outline small"
                          onClick={() =>
                            action(() =>
                              write("service", barber.id, { ...o, active: !o.active })
                            )
                          }
                        >
                          {o.active ? "Desactivar" : "Activar"}
                        </button>
                      </div>
                    ))}
                </section>
              ) : (
                <section className="empty">
                  Selecciona un barbero para configurar sus servicios y horarios.
                </section>
              )}
            </div>

            {barber && (
              <div className="manage-columns">
                <Schedule
                  key={`${barber.id}-${JSON.stringify(team.periods)}`}
                  barber={barber}
                  periods={team.periods.filter((p) => p.barberId === barber.id)}
                  zone={shop.timeZone}
                  busy={busy}
                  save={async (periods) => {
                    const ok = await action(() => write("schedule", barber.id, periods));
                    if (ok) goToNextTab("team");
                  }}
                />
                <section className="panel">
                  <h2>Descansos y bloqueos</h2>
                  <p className="muted">
                    Fechas en la zona de tu navegador:{" "}
                    {Intl.DateTimeFormat().resolvedOptions().timeZone}.
                  </p>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const f = new FormData(e.currentTarget);
                      action(() =>
                        write("addBlock", barber.id, {
                          start: new Date(f.get("start")).toISOString(),
                          end: new Date(f.get("end")).toISOString(),
                        })
                      );
                    }}
                  >
                    <Field label="Desde">
                      <input name="start" type="datetime-local" required />
                    </Field>
                    <Field label="Hasta">
                      <input name="end" type="datetime-local" required />
                    </Field>
                    <button className="outline" disabled={busy}>
                      Bloquear periodo
                    </button>
                  </form>
                  {team.blocks
                    .filter((b) => b.barberId === barber.id)
                    .map((b) => (
                      <div className="list-row" key={b.id}>
                        <span>
                          {dateLabel(b.startUtc + "Z", shop.timeZone)}
                          <small>Hasta {dateLabel(b.endUtc + "Z", shop.timeZone)}</small>
                        </span>
                        <button
                          className="text-button"
                          disabled={busy}
                          onClick={() => action(() => write("deleteBlock", b.id))}
                        >
                          Quitar
                        </button>
                      </div>
                    ))}
                </section>
              </div>
            )}
          </>
        ))}

      {tab === "products" &&
        (!selected ? (
          <p className="empty">Registra primero una barbería.</p>
        ) : (
          <section className="panel">
            <h2>Productos y existencias</h2>
            <p className="muted">
              Indica las unidades disponibles, descontando los encargos activos. Cancelar una cita
              devuelve sus unidades automáticamente.
            </p>
            <ProductEditor
              key={selected}
              busy={busy}
              save={(p) => action(() => write("addProduct", selected, p))}
            />
            {team?.products.map((p) => (
              <ProductEditor
                key={JSON.stringify(p)}
                product={p}
                busy={busy}
                save={(r) => action(() => write("editProduct", p.id, r))}
              />
            ))}
            {Number(selected) > 0 && (
              <div className="actions" style={{ marginTop: "24px", justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="primary"
                  onClick={() => goToNextTab("products")}
                >
                  Continuar a Reseñas →
                </button>
              </div>
            )}
          </section>
        ))}
    </section>
  );
}

function listenForRefresh(owner, load) {
  const changed = (event) => {
    if (event.newValue === null && event.key?.startsWith("entrecortes:reserva:barbero:" + owner + ":"))
      load();
  };
  window.addEventListener("storage", changed);
  window.addEventListener("online", load);
  window.addEventListener(agendaEvent, load);
  return () => {
    window.removeEventListener("storage", changed);
    window.removeEventListener("online", load);
    window.removeEventListener(agendaEvent, load);
  };
}

function Schedule({ barber, periods, zone, save, busy }) {
  const [rows, setRows] = useState(
    periods.map((p) => ({
      day: p.day,
      startMinute: p.startMinute,
      endMinute: p.endMinute,
    }))
  );
  const format = (value) =>
    `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
  const parse = (value) => {
    const [h, m] = value.split(":").map(Number);
    return h * 60 + m;
  };
  function update(i, field, value) {
    setRows(rows.map((r, j) => (j === i ? { ...r, [field]: value } : r)));
  }
  return (
    <section className="panel">
      <h2>Horario de {barber.name}</h2>
      <p className="muted">
        Zona: {zone}. Usa dos periodos en un día para dejar un descanso entre ellos. Los cambios
        aplican a nuevas reservas; las citas existentes conservan su horario.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save(rows);
        }}
      >
        {rows.map((r, i) => (
          <div className="schedule-row" key={i}>
            <select
              aria-label="Día de la semana"
              value={r.day}
              onChange={(e) => update(i, "day", Number(e.target.value))}
            >
              {["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"].map(
                (d, v) => (
                  <option key={v} value={v}>
                    {d}
                  </option>
                )
              )}
            </select>
            <input
              aria-label="Hora de inicio"
              type="time"
              required
              value={format(r.startMinute)}
              onChange={(e) => update(i, "startMinute", parse(e.target.value))}
            />
            <input
              aria-label="Hora de fin"
              type="time"
              required
              value={format(r.endMinute)}
              onChange={(e) => update(i, "endMinute", parse(e.target.value))}
            />
            <button
              type="button"
              aria-label="Eliminar periodo"
              onClick={() => setRows(rows.filter((_, j) => j !== i))}
            >
              ×
            </button>
          </div>
        ))}
        <div className="actions">
          <button
            type="button"
            className="outline"
            onClick={() => setRows([...rows, { day: 1, startMinute: 540, endMinute: 1080 }])}
          >
            + Periodo
          </button>
          <button disabled={busy} className="primary">
            Guardar horario y continuar →
          </button>
        </div>
      </form>
    </section>
  );
}

function ProductEditor({ product, save, busy }) {
  return (
    <form
      className="product-editor"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const f = new FormData(form);
        const stored = await save({
          name: f.get("name"),
          description: f.get("description"),
          price: Number(f.get("price")),
          stock: Number(f.get("stock")),
          active: f.get("active") === "on",
        });
        if (stored && !product) form.reset();
      }}
    >
      <h3>{product ? product.name : "Nuevo producto"}</h3>
      <div className="form-row">
        <Field label="Nombre">
          <input name="name" required maxLength="120" defaultValue={product?.name} />
        </Field>
        <Field label="Descripción">
          <input
            name="description"
            required
            maxLength="1000"
            defaultValue={product?.description}
          />
        </Field>
        <Field label="Precio MXN">
          <input
            name="price"
            required
            type="number"
            min="0"
            max="9999999"
            step="0.01"
            defaultValue={product?.price}
          />
        </Field>
        <Field label="Unidades disponibles">
          <input
            name="stock"
            required
            type="number"
            min="0"
            max="1000000"
            defaultValue={product?.stock || 0}
          />
        </Field>
      </div>
      <div className="actions">
        <label className="checkbox">
          <input type="checkbox" name="active" defaultChecked={product?.active ?? true} />{" "}
          Publicado
        </label>
        <button className="outline small" disabled={busy}>
          {product ? "Actualizar producto" : "Añadir producto"}
        </button>
      </div>
    </form>
  );
}

export default Manage;