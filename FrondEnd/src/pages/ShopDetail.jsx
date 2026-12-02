import { useEffect, useState, useSyncExternalStore } from "react";
import { api, money } from "../api";
import { requestedInstant } from "../pwa/horario";
import { serverOnline, watchConnection } from "../pwa/red";
import { readPublic } from "../pwa/catalogo";
import ShopPhoto from "../pwa/ShopPhoto";
import { ownerPreview, serverId } from "../pwa/gestion";
import { addRequest, localRequests } from "../pwa/reservas";
import Field from "../components/Field";
import ReviewList from "../components/ReviewList";
import LocationMap from "../maps/LocationMap";

const phone = window.matchMedia("(max-width: 650px)");
function watchLayout(notify) {
  phone.addEventListener("change", notify);
  return () => phone.removeEventListener("change", notify);
}

function ShopDetail({ id, user, login, back, notify, booked, preferredCut }) {
  const online = useSyncExternalStore(watchConnection, serverOnline);
  const mobile = useSyncExternalStore(watchLayout, () => phone.matches);
  const role = user?.role,
    owner = user?.id;
  const [data, setData] = useState(null);
  const [selectedBarberName, setSelectedBarberName] = useState("");
  const [offerId, setOfferId] = useState("");
  const [date, setDate] = useState("");
  const [slots, setSlots] = useState([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [manual, setManual] = useState(false);
  const [clock, setClock] = useState("");
  const [start, setStart] = useState("");
  const [quantities, setQuantities] = useState({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      const key = role === "Barber" ? serverId(owner, id) : id;
      if (role === "Barber") {
        const rows = localRequests(owner, "Barber");
        if (
          id < 0 ||
          !serverOnline() ||
          rows.some((row) => row.kind === "management" && serverId(owner, row.shopId) === key)
        ) {
          const local = ownerPreview(owner, id, rows);
          if (local) return local;
        }
      }
      return readPublic("/shops/" + key);
    }
    load()
      .then((value) => {
        if (!active) return;
        setData(value);
        if (preferredCut && value?.offerings?.length) {
          const target = preferredCut.name.toLowerCase();
          const match = value.offerings.find(
            (o) =>
              (preferredCut.haircutId && o.haircutId === preferredCut.haircutId) ||
              o.name.toLowerCase().includes(target)
          );
          if (match) {
            setOfferId(String(match.id));
            const matchedBarber = value.barbers?.find((b) => b.id === match.barberId);
            if (matchedBarber?.name) setSelectedBarberName(matchedBarber.name.trim());
          }
        }
      })
      .catch((error) => {
        if (active) notify(error.message);
      });
    return () => {
      active = false;
    };
  }, [id, notify, owner, role, preferredCut]);

  useEffect(() => {
    if (!offerId || !date) return;
    let cancelled = false;
    readPublic(`/offerings/${offerId}/slots?date=${date}`)
      .then((value) => {
        if (!cancelled) {
          setSlots(value);
          setManual(!serverOnline() && !value.length);
        }
      })
      .catch((e) => {
        if (!cancelled) {
          if (e.cause instanceof TypeError) setManual(true);
          else notify(e.message);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingSlots(false);
      });
    return () => {
      cancelled = true;
    };
  }, [offerId, date, notify]);

  if (!data)
    return (
      <p className="empty">
        Cargando perfil… <button onClick={back}>Volver</button>
      </p>
    );

  const { shop, barbers, offerings, products, photos } = data;

  // Agrupa barberos con el mismo nombre para evitar botones repetidos
  const uniqueBarberNames = Array.from(
    new Set(barbers.map((b) => (b.name || "").trim()).filter(Boolean))
  );
  const activeBarberName = selectedBarberName || uniqueBarberNames[0] || "";
  const matchingBarberIds = new Set(
    barbers
      .filter((b) => (b.name || "").trim() === activeBarberName)
      .map((b) => b.id)
  );
  const visibleOfferings = activeBarberName
    ? offerings.filter((o) => matchingBarberIds.has(o.barberId))
    : offerings;

  const offer = offerings.find((o) => o.id === Number(offerId));
  const total =
    (offer?.price || 0) +
    products.reduce((sum, p) => sum + p.price * (quantities[p.id] || 0), 0);
  const manualTime =
    manual || Boolean(clock) || (!online && !loadingSlots && offerId && date && !slots.length);

  function changeSlot(field, value) {
    setStart("");
    setClock("");
    setManual(false);
    setSlots([]);
    setLoadingSlots(true);
    field(value);
  }

  async function reserve(e) {
    e.preventDefault();
    if (!user) {
      login();
      return;
    }
    if (!offerId) {
      notify("Selecciona un corte para continuar.");
      return;
    }
    setBusy(true);
    try {
      const body = {
        offeringId: Number(offerId),
        start: manualTime ? requestedInstant(date, clock, shop.timeZone) : start,
        items: products
          .filter((p) => quantities[p.id] > 0)
          .map((p) => ({ productId: p.id, quantity: Number(quantities[p.id]) })),
      };
      if (navigator.locks) {
        await addRequest(user.id, body, shop.name + " · " + offer.name, shop.timeZone, {
          shopId: shop.id,
          barber: barbers.find((b) => b.id === offer.barberId)?.name,
          cut: offer.name,
          items: body.items.map((i) => ({
            name: products.find((p) => p.id === i.productId)?.name,
            quantity: i.quantity,
          })),
        });
      } else {
        if (!navigator.onLine)
          throw Error("Abre la PWA en HTTPS para guardar una reserva sin conexión.");
        const result = await api("/bookings", { method: "POST", body });
        notify(`Cita #${result.id} registrada. Total: ${money(result.total)}.`);
      }
      booked();
    } catch (e) {
      notify(e.message);
      setStart("");
      setSlots([]);
      if (offerId && date)
        readPublic(`/offerings/${offerId}/slots?date=${date}`)
          .then(setSlots)
          .catch(() => {});
    } finally {
      setBusy(false);
    }
  }

  const lat = shop.latitude,
    lon = shop.longitude;

  const locationCard = (
    <section className="panel">
      <p className="eyebrow">CONOCE EL ESPACIO</p>
      <h2>El lugar de tu próximo corte</h2>
      {photos.length > 0 ? (
        <div className="gallery">
          {photos.map((p) => (
            <figure key={p.id}>
              <ShopPhoto photo={p} owner={owner} alt={`${p.kind} de ${shop.name}`} />
              <figcaption>{p.kind === "Exterior" ? "Exterior" : "Interior"}</figcaption>
            </figure>
          ))}
        </div>
      ) : (
        <p className="muted">
          La barbería todavía no ha publicado fotos de sus instalaciones.
        </p>
      )}
      <LocationMap latitude={lat} longitude={lon} title={"Mapa de " + shop.name} />
      {online && (
        <a
          href={`https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=17/${lat}/${lon}`}
          target="_blank"
          rel="noreferrer"
        >
          Abrir mapa y ubicación ↗
        </a>
      )}
    </section>
  );

  const productFields = (
    <>
      {products.length ? (
        products.map((p) => (
          <div className="product-row" key={p.id}>
            <div>
              <h3>{p.name}</h3>
              <p>{p.description}</p>
              <small>
                {p.stock} disponibles · {money(p.price)}
              </small>
            </div>
            <Field label="Cantidad">
              <input
                aria-label={`Cantidad de ${p.name}`}
                type="number"
                min="0"
                max={Math.min(100, p.stock)}
                value={quantities[p.id] || 0}
                onChange={(e) =>
                  setQuantities({
                    ...quantities,
                    [p.id]: Math.max(0, Math.min(100, p.stock, Number(e.target.value))),
                  })
                }
              />
            </Field>
          </div>
        ))
      ) : (
        <p className="muted">Aún no hay productos publicados.</p>
      )}
      <small>
        Los productos se encargan junto con tu cita y se pagan en la barbería.
      </small>
    </>
  );

  const bookingCard = (
    <aside className="panel booking-panel">
      <p className="eyebrow">HAZ UN ESPACIO PARA TI</p>
      <h2>Reserva tu cita</h2>
      <form onSubmit={reserve}>
        {uniqueBarberNames.length > 0 && (
          <div className="field">
            <span
              style={{
                fontSize: "0.78rem",
                fontWeight: 600,
                letterSpacing: "0.08em",
                textTransform: "uppercase",
                color: "var(--text-secondary)",
              }}
            >
              1 · Barbero
            </span>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
              {uniqueBarberNames.map((barberName) => {
                const isSelected = barberName === activeBarberName;
                return (
                  <button
                    type="button"
                    key={barberName}
                    onClick={() => {
                      setSelectedBarberName(barberName);
                      changeSlot(setOfferId, "");
                    }}
                    style={{
                      flex: "1 1 auto",
                      height: "auto",
                      minHeight: "42px",
                      padding: "9px 16px",
                      borderRadius: "999px",
                      fontSize: "0.9rem",
                      fontWeight: isSelected ? 600 : 500,
                      letterSpacing: "0.01em",
                      border: isSelected
                        ? "1.5px solid var(--accent-forest)"
                        : "1px solid var(--border-hairline)",
                      background: isSelected ? "var(--accent-forest)" : "var(--bg-surface)",
                      color: isSelected ? "#faf8f5" : "var(--text-primary)",
                      boxShadow: isSelected ? "0 6px 16px -6px rgba(31, 58, 46, 0.4)" : "none",
                    }}
                  >
                    ✂ {barberName}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div className="field">
          <span
            style={{
              fontSize: "0.78rem",
              fontWeight: 600,
              letterSpacing: "0.08em",
              textTransform: "uppercase",
              color: "var(--text-secondary)",
            }}
          >
            2 · Servicio y estilo
          </span>
          {visibleOfferings.length ? (
            <div
              role="radiogroup"
              aria-label="Servicio y estilo"
              style={{
                border: "1px solid var(--border-hairline)",
                borderRadius: "14px",
                background: "var(--bg-surface)",
                overflow: "hidden",
              }}
            >
              {visibleOfferings.map((o, idx) => {
                const selected = String(o.id) === String(offerId);
                return (
                  <button
                    type="button"
                    key={o.id}
                    role="radio"
                    aria-checked={selected}
                    onClick={() => changeSlot(setOfferId, String(o.id))}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "14px",
                      width: "100%",
                      height: "auto",
                      minHeight: "58px",
                      padding: "13px 16px",
                      borderRadius: 0,
                      borderTop: idx > 0 ? "1px solid var(--border-hairline)" : "none",
                      borderLeft: selected
                        ? "3.5px solid var(--accent-gold)"
                        : "3.5px solid transparent",
                      background: selected ? "var(--bg-subtle)" : "transparent",
                      textAlign: "left",
                      lineHeight: 1.35,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: "12px", minWidth: 0 }}>
                      <span
                        style={{
                          width: "20px",
                          height: "20px",
                          borderRadius: "50%",
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          fontSize: "0.72rem",
                          fontWeight: 700,
                          border: selected ? "none" : "1.5px solid var(--border-strong)",
                          background: selected ? "var(--accent-forest)" : "transparent",
                          color: "#faf8f5",
                          flexShrink: 0,
                        }}
                      >
                        {selected ? "✓" : ""}
                      </span>
                      <div style={{ minWidth: 0 }}>
                        <div
                          style={{
                            fontWeight: 600,
                            fontSize: "0.95rem",
                            color: "var(--text-primary)",
                          }}
                        >
                          {o.name}
                        </div>
                        <div style={{ fontSize: "0.8rem", color: "var(--text-secondary)" }}>
                          Duración estimada · {o.minutes} min
                        </div>
                      </div>
                    </div>
                    <span
                      style={{
                        whiteSpace: "nowrap",
                        fontWeight: 700,
                        fontSize: "0.95rem",
                        color: selected ? "var(--accent-gold)" : "var(--accent-forest)",
                      }}
                    >
                      {money(o.price)}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="muted">Este barbero aún no tiene servicios asignados.</p>
          )}
        </div>

        <Field label={`3 · Fecha (${shop.timeZone})`}>
          <input
            type="date"
            required
            value={date}
            onChange={(e) => changeSlot(setDate, e.target.value)}
          />
        </Field>
        {manualTime ? (
          <Field label={"Hora solicitada · " + shop.timeZone}>
            <input type="time" required value={clock} onChange={(e) => setClock(e.target.value)} />
            <small>Se comprobará la disponibilidad al reconectar.</small>
          </Field>
        ) : (
          <Field label="4 · Horario disponible">
            <select required value={start} onChange={(e) => setStart(e.target.value)}>
              <option value="">
                {loadingSlots && offerId && date ? "Consultando…" : "Selecciona una hora"}
              </option>
              {slots.map((s) => (
                <option key={s.start} value={s.start}>
                  {s.label}
                </option>
              ))}
            </select>
          </Field>
        )}
        {!manualTime && offerId && date && !loadingSlots && slots.length === 0 && (
          <p className="muted">
            {online
              ? "No hay horarios disponibles. Prueba otro día."
              : "Sin horarios guardados para esta selección."}
          </p>
        )}
        {mobile && products.length > 0 && (
          <details className="booking-products">
            <summary>Productos opcionales</summary>
            {productFields}
          </details>
        )}
        <div className="receipt">
          <p>
            <span>Servicio</span>
            <b>{money(offer?.price || 0)}</b>
          </p>
          {products
            .filter((p) => quantities[p.id] > 0)
            .map((p) => (
              <p key={p.id}>
                <span>
                  {p.name} × {quantities[p.id]}
                </span>
                <b>{money(p.price * quantities[p.id])}</b>
              </p>
            ))}
          <p className="total">
            <span>Total estimado</span>
            <b>{money(total)}</b>
          </p>
        </div>
        <p className="muted">Pago en el establecimiento. La barbería confirma tu cita.</p>
        <button
          className="primary"
          disabled={
            busy ||
            !offerId ||
            !(manualTime ? clock : start) ||
            (user && user.role !== "Client")
          }
        >
          {busy
            ? "Reservando…"
            : user
              ? "Reservar cita"
              : "Iniciar sesión para reservar"}
        </button>
        {user && user.role !== "Client" && (
          <p className="muted">Usa una cuenta de cliente para reservar.</p>
        )}
      </form>
    </aside>
  );

  return (
    <>
      <button className="text-button" onClick={back}>
        ← Todas las barberías
      </button>

      <section
        className="panel"
        style={{
          marginTop: "12px",
          marginBottom: "24px",
          padding: mobile ? "20px" : "28px 32px",
          display: "grid",
          gridTemplateColumns: mobile ? "1fr" : "1.4fr 1fr",
          gap: "24px",
          alignItems: "center",
          borderLeft: "4px solid var(--accent-gold)",
        }}
      >
        <div>
          <p className="eyebrow" style={{ marginBottom: "6px" }}>
            BARBERÍA VERIFICADA · K'IIN BARBER
          </p>
          <h1 style={{ fontSize: "clamp(2rem, 3.6vw, 3rem)", marginBottom: "10px" }}>
            {shop.name}
          </h1>
          {shop.description && (
            <p style={{ color: "var(--text-secondary)", marginBottom: "16px", maxWidth: "54ch" }}>
              {shop.description}
            </p>
          )}
          <div style={{ display: "flex", flexWrap: "wrap", gap: "10px" }}>
            <span
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "6px",
                padding: "6px 12px",
                borderRadius: "999px",
                background: "var(--bg-subtle)",
                fontSize: "0.85rem",
                color: "var(--text-primary)",
              }}
            >
              📍 {shop.address}
            </span>
            {shop.phone && (
              <a
                href={`tel:${shop.phone}`}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                  padding: "6px 12px",
                  borderRadius: "999px",
                  background: "var(--bg-subtle)",
                  fontSize: "0.85rem",
                  color: "var(--text-primary)",
                }}
              >
                📞 {shop.phone}
              </a>
            )}
          </div>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(2, 1fr)",
            gap: "12px",
            padding: "16px",
            borderRadius: "14px",
            background: "var(--bg-subtle)",
            border: "1px solid var(--border-hairline)",
          }}
        >
          <div>
            <small style={{ color: "var(--text-secondary)", display: "block" }}>Servicios</small>
            <strong style={{ fontSize: "1.2rem", color: "var(--text-primary)" }}>
              {offerings.length} {offerings.length === 1 ? "corte" : "cortes"}
            </strong>
          </div>
          <div>
            <small style={{ color: "var(--text-secondary)", display: "block" }}>Equipo</small>
            <strong style={{ fontSize: "1.2rem", color: "var(--text-primary)" }}>
              {uniqueBarberNames.length}{" "}
              {uniqueBarberNames.length === 1 ? "barbero" : "barberos"}
            </strong>
          </div>
          <div>
            <small style={{ color: "var(--text-secondary)", display: "block" }}>Desde</small>
            <strong style={{ fontSize: "1.1rem", color: "var(--accent-gold)" }}>
              {offerings.length
                ? money(Math.min(...offerings.map((o) => o.price)))
                : "—"}
            </strong>
          </div>
          <div>
            <small style={{ color: "var(--text-secondary)", display: "block" }}>Pago</small>
            <strong style={{ fontSize: "0.95rem", color: "var(--text-primary)" }}>
              En sucursal
            </strong>
          </div>
        </div>
      </section>

      <div className="detail-layout">
        {mobile ? (
          <>
            {bookingCard}
            {locationCard}
          </>
        ) : (
          <>
            <div>
              {locationCard}
              <section className="panel">
                <p className="eyebrow">PARA LLEVAR TU ESTILO CONTIGO</p>
                <h2>Productos del establecimiento</h2>
                {productFields}
              </section>
            </div>
            {bookingCard}
          </>
        )}
      </div>
      {id > 0 && (
        <>
          <ReviewList key={id} endpoint={`/shops/${id}/reviews`} />
          {user?.role === "Client" ? (
            <ShopCommentForm shopId={id} notify={notify} />
          ) : !user ? (
            <section className="panel">
              <p className="muted">
                ¿Ya conoces esta barbería?{" "}
                <button type="button" className="text-button" onClick={login}>
                  Inicia sesión como cliente
                </button>{" "}
                para dejar tu calificación y comentario.
              </p>
            </section>
          ) : null}
        </>
      )}
    </>
  );
}

function ShopCommentForm({ shopId, notify }) {
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);

  async function submitReview(e) {
    e.preventDefault();
    if (!navigator.onLine) {
      notify("Conéctate a internet para publicar tu comentario.");
      return;
    }
    setBusy(true);
    try {
      await api(`/shops/${shopId}/reviews`, {
        method: "POST",
        body: { rating, comment },
      });
      setComment("");
      setRating(5);
      notify("¡Gracias! Tu comentario ha sido publicado.");
      window.dispatchEvent(new Event("entrecortes:agenda"));
    } catch (error) {
      notify(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <p className="eyebrow">COMPARTE TU EXPERIENCIA</p>
      <h2>Deja una reseña</h2>
      <form onSubmit={submitReview}>
        <fieldset className="review-rating">
          <legend className="muted">Calificación</legend>
          <div className="rating-options">
            {[1, 2, 3, 4, 5].map((star) => (
              <label key={star} className={star <= rating ? "selected" : ""}>
                <input
                  type="radio"
                  name="rating"
                  value={star}
                  checked={rating === star}
                  onChange={() => setRating(star)}
                />
                ★
              </label>
            ))}
          </div>
        </fieldset>
        <Field label="Tu comentario">
          <textarea
            rows="3"
            maxLength="1000"
            required
            placeholder="Cuéntanos qué te pareció el servicio, el ambiente o la atención…"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
        </Field>
        <div className="actions">
          <button className="primary" disabled={busy || !comment.trim()}>
            {busy ? "Publicando…" : "Publicar reseña"}
          </button>
        </div>
      </form>
    </section>
  );
}

export default ShopDetail;