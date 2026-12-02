import { useEffect, useState } from "react";
import { serverOnline, watchConnection } from "../pwa/red";
import { readPublic } from "../pwa/catalogo";

function normalizeText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function Explore({ open, notify, cutFilter, onClearCutFilter }) {
  const [shops, setShops] = useState(null);
  const [shopCuts, setShopCuts] = useState({});
  const [query, setQuery] = useState("");

  useEffect(() => {
    let version = 0;
    async function load() {
      const request = ++version;
      try {
        const list = await readPublic("/shops");
        if (request === version) setShops(list);
      } catch (error) {
        if (request === version) {
          notify(error.message);
          setShops([]);
        }
      }
    }
    load();
    const stop = watchConnection(() => {
      if (serverOnline()) load();
    });
    return () => {
      ++version;
      stop();
    };
  }, [notify]);

  useEffect(() => {
    if (!shops || !shops.length) return;
    let active = true;
    Promise.all(
      shops.map(async (s) => {
        if (Array.isArray(s.offerings)) return [s.id, s.offerings];
        try {
          const detail = await readPublic("/shops/" + s.id);
          return [s.id, detail?.offerings || []];
        } catch {
          return [s.id, []];
        }
      })
    ).then((entries) => {
      if (active) setShopCuts(Object.fromEntries(entries));
    });
    return () => {
      active = false;
    };
  }, [shops]);

  const catalogLoaded = shops !== null;
  useEffect(() => {
    if (catalogLoaded && (window.location.hash === "#barberias" || cutFilter)) {
      document.getElementById("barberias")?.scrollIntoView({ behavior: "smooth" });
    }
  }, [catalogLoaded, cutFilter]);

  const normalizedCut = normalizeText(cutFilter?.name);
  const normalizedQuery = normalizeText(query);

  const visible = shops?.filter((s) => {
    const offerings = shopCuts[s.id] || [];
    if (normalizedCut) {
      const hasCut = offerings.some((o) => {
        const offerName = normalizeText(o.name);
        return (
          (cutFilter.haircutId && o.haircutId === cutFilter.haircutId) ||
          offerName === normalizedCut ||
          offerName.includes(normalizedCut) ||
          normalizedCut.includes(offerName)
        );
      });
      if (!hasCut) return false;
    }

    if (!normalizedQuery) return true;
    const cutsText = offerings.map((o) => o.name).join(" ");
    return normalizeText(`${s.name} ${s.address} ${cutsText}`).includes(normalizedQuery);
  });

  return (
    <>
      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow">BUEN ESTILO. SIN ESPERAS.</p>
          <h1>
            Tu próximo corte
            <br />
            empieza <em>aquí.</em>
          </h1>
          <p>
            Encuentra tu barbería, elige a tu barbero y reserva un espacio para
            ti.
          </p>
          <a href="#barberias" className="primary link-button">
            Encuentra tu barbería ↗
          </a>
        </div>
        <div className="hero-media">
          <img src="/logo-kiin.png" alt="Logo K'iin Barber" className="hero-logo-full" />
        </div>
      </section>
      <section id="barberias">
        <div className="section-head">
          <div>
            <p className="eyebrow">DESCUBRE TU PRÓXIMO LUGAR</p>
            <h2>Barberías para ti</h2>
          </div>
          <input
            aria-label="Buscar barbería, dirección o corte"
            className="search"
            placeholder="Buscar barbería, dirección o corte…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        {cutFilter && (
          <div
            className="panel"
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "12px",
              marginBottom: "20px",
              padding: "14px 18px",
            }}
          >
            <span>
              Mostrando barberías que realizan: <strong>{cutFilter.name}</strong>
            </span>
            <button type="button" className="outline small" onClick={onClearCutFilter}>
              Quitar filtro ×
            </button>
          </div>
        )}

        {!shops ? (
          <p className="empty">Cargando barberías…</p>
        ) : visible.length ? (
          <div className="shop-grid">
            {visible.map((s, i) => (
              <button
                className="shop-card"
                key={s.id}
                onClick={() => open(s.id)}
              >
                <div className="shop-cover">
                  {s.photo ? (
                    <img src={s.photo} alt={`Instalaciones de ${s.name}`} />
                  ) : (
                    <div className="cover-placeholder">
                      <span>✂</span>
                      <small>DESCUBRE TU ESTILO</small>
                    </div>
                  )}
                  <span className="number">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                </div>
                <div className="card-body">
                  <h3>
                    {s.name}
                    <span>↗</span>
                  </h3>
                  <p>{s.address}</p>
                  <span className="chip">
                    {cutFilter ? `Disponible: ${cutFilter.name}` : "Ver cortes y horarios"}
                  </span>
                </div>
              </button>
            ))}
          </div>
        ) : (
          <div className="empty">
            <h3>
              {cutFilter || query
                ? "No encontramos barberías con ese criterio"
                : "Las próximas barberías estarán aquí"}
            </h3>
            <p>
              {cutFilter
                ? `Aún no hay barberías registradas que ofrezcan "${cutFilter.name}".`
                : query
                  ? "Prueba con otra dirección, corte o nombre."
                  : "¿Tienes una barbería? Crea una cuenta de barbero y publica tu establecimiento."}
            </p>
            {cutFilter && (
              <button type="button" className="outline" onClick={onClearCutFilter}>
                Ver todas las barberías
              </button>
            )}
          </div>
        )}
      </section>
      <section className="steps">
        <div>
          <b>01</b>
          <h3>Encuentra tu lugar</h3>
          <p>Consulta servicios, ubicación e instalaciones.</p>
        </div>
        <div>
          <b>02</b>
          <h3>Elige tu estilo</h3>
          <p>Selecciona corte, barbero y productos.</p>
        </div>
        <div>
          <b>03</b>
          <h3>Reserva tu momento</h3>
          <p>Elige un horario disponible y revisa tu total.</p>
        </div>
      </section>
    </>
  );
}

export default Explore;