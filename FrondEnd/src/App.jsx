import { useEffect, useRef, useState } from "react";
import { api } from "./api";
import { syncRequests, queueEvent, localRequests } from "./pwa/reservas";
import { identityKey, rememberAccount, offlineAccount } from "./pwa/cuentas";
import InstallMenu from "./components/InstallMenu";
import ConnectionNotice from "./components/ConnectionNotice";
import { serverOnline, watchConnection } from "./pwa/red";
import { leaveDevice, finishLogout, logoutKey } from "./pwa/sesion";
import "./App.css";
import Auth from "./pages/Auth";
import Explore from "./pages/Explore";
import ShopDetail from "./pages/ShopDetail";
import Bookings from "./pages/Bookings";
import Manage from "./pages/Manage";
import Catalog from "./pages/Catalog";
import Branches from "./pages/Branches";
import useBranches from "./branches/useBranches";
import OfflineMaps from "./maps/OfflineMaps";
// Importación del componente de Realidad Aumentada (RA)
import { SimulacionView } from "./components/Simulacion/SimulacionView";

function App() {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);
  const [page, setPage] = useState("explore");
  const [shopId, setShopId] = useState(null);
  const [message, setMessage] = useState("");
  const [auth, setAuth] = useState(false);
  const sessionVersion = useRef(0);

  const branches = useBranches();
  const loadBranches = branches.load;
  const activeShop = branches.shops.find((shop) => shop.id === branches.activeShopId);

  useEffect(() => {
    let active = true;
    async function refresh() {
      const current = ++sessionVersion.current;
      try {
        await finishLogout();
        const account = await api("/auth/me");
        if (!active || current !== sessionVersion.current) return;
        const previous = offlineAccount();
        if (!account && previous && localRequests(previous.id, previous.role).length) {
          setMessage("Inicia sesión con la misma cuenta para enviar los cambios guardados.");
        }
        rememberAccount(account);
        setUser(account);
      } catch (error) {
        if (!active || current !== sessionVersion.current) return;
        if (error instanceof TypeError) setUser(localStorage.getItem(logoutKey) ? null : offlineAccount());
        else setMessage(error.message);
      } finally {
        if (active && current === sessionVersion.current) setReady(true);
      }
    }
    function accountChanged(event) {
      if (event.key === identityKey || event.key === logoutKey || event.key === null) {
        ++sessionVersion.current;
        setUser(localStorage.getItem(logoutKey) ? null : offlineAccount());
        setPage("explore");
        refresh();
      }
    }
    refresh();
    window.addEventListener("storage", accountChanged);
    const stopWatching = watchConnection(() => { if (serverOnline()) refresh(); });
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      window.removeEventListener("storage", accountChanged);
      stopWatching();
      window.removeEventListener("focus", refresh);
    };
  }, []);

  function chooseShop(id) {
    if (branches.select(id)) setPage("manage");
  }
  function manageShop() {
    if (branches.loading || branches.error) setPage("branches");
    else if (!branches.shops.length) setPage("createBranch");
    else setPage(activeShop ? "manage" : "branches");
  }
  async function savedShop(id) {
    const destination = await loadBranches(user, id, true);
    if (destination) setPage(destination.page);
  }

  const role = user?.role;
  const owner = ["Client", "Barber", "Admin"].includes(role) ? user.id : null;
  useEffect(() => {
    if (role !== "Barber" || !owner) return;
    let active = true;
    loadBranches({id:owner, role}, null, true).then(destination => {
      if (active && destination) setPage(destination.page);
    }).catch(error => {if (active) setMessage(error.message);});
    return () => {active=false;};
  }, [owner, role, loadBranches]);

  useEffect(() => {
    if (!owner) return;
    const sync = () => syncRequests(owner, role).catch(error => {
      if (!(error instanceof TypeError)) setMessage(error.message);
    });
    sync();
    const onVisible = () => { if (document.visibilityState === "visible") sync(); };
    document.addEventListener("visibilitychange",onVisible);
    const stopWatching = watchConnection(() => { if (serverOnline()) sync(); });
    window.addEventListener(queueEvent, sync);
    const timer = window.setInterval(sync, 20000);
    return () => {
      document.removeEventListener("visibilitychange",onVisible);
      stopWatching();
      window.removeEventListener(queueEvent, sync);
      window.clearInterval(timer);
    };
  }, [owner, role]);

  useEffect(() => {
    if (message !== "Sesión iniciada." || !window.matchMedia("(max-width: 650px)").matches) return;
    const timer = window.setTimeout(() => setMessage(""), 2200);
    return () => window.clearTimeout(timer);
  }, [message]);

  function openAuth() {
    if (serverOnline()) setAuth(true);
    else setMessage("Conéctate para iniciar sesión.");
  }

  function openShop(id) {
    setShopId(id);
    setPage("explore");
  }

  return (
    <>
      <ConnectionNotice key={role + ":" + owner} owner={owner} role={role} sessionReady={ready} />
      <header className="topbar">
        <button
          className="brand"
          onClick={() => {
            setShopId(null);
            setPage("explore");
          }}
        >
          ✂{" "}
          <span>
            K'iin <span className="gold">BARBER</span>
            <small>BARBERÍAS · CITAS · ESTILO</small>
          </span>
        </button>
        <nav aria-label="Navegación principal">
          <button
            className={page === "explore" ? "nav active" : "nav"}
              aria-current={page === "explore" ? "page" : undefined}
            onClick={() => {
              setPage("explore");
              setShopId(null);
            }}
          >
            Explorar
          </button>

          {/* Botón de navegación para acceder a la previsualización por Realidad Aumentada (RF-09, RF-12) */}
          <button
            className={page === "simulacion" ? "nav active" : "nav"}
              aria-current={page === "simulacion" ? "page" : undefined}
            onClick={() => {
              setPage("simulacion");
              setShopId(null);
            }}
          >
            Simulador RA
          </button>

          <button className={page === "offlineMaps" ? "nav active" : "nav"} aria-current={page === "offlineMaps" ? "page" : undefined} onClick={() => setPage("offlineMaps")}>Mapa offline</button>
          {user && (
            <button
              className={page === "bookings" ? "nav active" : "nav"}
              aria-current={page === "bookings" ? "page" : undefined}
              onClick={() => user.role === "Barber" && !activeShop ? manageShop() : setPage("bookings")}
            >
              Mis citas
            </button>
          )}
          {user?.role === "Barber" && (
            <button
              className={["manage", "branches", "createBranch"].includes(page) ? "nav active" : "nav"}
              aria-current={["manage", "branches", "createBranch"].includes(page) ? "page" : undefined}
              onClick={manageShop}
            >
              Mis sucursales
            </button>
          )}
          {user?.role === "Admin" && (
            <button className="nav" aria-current={page === "admin" ? "page" : undefined} onClick={() => setPage("admin")}>
              Catálogo
            </button>
          )}
        </nav>
        {user?.role === "Barber" && branches.shops.length > 0 && (
          <label className="branch-nav">Sucursal activa
            <select aria-label="Sucursal activa" value={branches.activeShopId ?? ""}
              onChange={(event) => event.target.value ? chooseShop(event.target.value) : setPage("branches")}>
              <option value="">Seleccionar sucursal</option>
              {branches.shops.map((shop) => <option key={shop.id} value={shop.id}>{shop.name}</option>)}
            </select>
          </label>
        )}
        {user ? (
          <div className="account">
            <span className="account-name">{user.name}</span>
            <button
              className="outline small"
              onClick={async () => {
                try {
                  ++sessionVersion.current;
                  leaveDevice(user);
                  branches.clear();
                  setUser(null);
                  setMessage("");
                  setPage("explore");
                  setShopId(null);
                  setMessage("");
                  if (navigator.onLine) await finishLogout();
                } catch (e) {
                  if (!(e instanceof TypeError)) setMessage(e.message);
                }
              }}
            >
              Salir
            </button>
          </div>
        ) : (
          <button
            className="primary small"
            disabled={!ready}
            onClick={openAuth}
          >
            Entrar / Registrarme
          </button>
        )}
        <InstallMenu />
      </header>
      {message && (
        <div role="alert" className="notice">
          <span>{message}</span>
          <button aria-label="Cerrar aviso" onClick={() => setMessage("")}>
            ×
          </button>
        </div>
      )}
      <main className={page === "simulacion" ? undefined : "pwa-flow"}>
        {page === "offlineMaps" && <OfflineMaps />}
        {page === "explore" &&
          (shopId ? (
            <ShopDetail
              key={shopId}
              id={shopId}
              user={user}
              login={openAuth}
              back={() => setShopId(null)}
              notify={setMessage}
              booked={() => setPage("bookings")}
            />
          ) : (
            <Explore open={openShop} notify={setMessage} />
          ))}

        {/* Renderizado condicional de la vista de Realidad Aumentada */}
        {page === "simulacion" && <SimulacionView key={role + ":" + owner} user={user} />}

        {page === "bookings" && user && (
          <Bookings key={role + ":" + owner + ":" + branches.activeShopId} user={user}
            shopId={role === "Barber" ? branches.activeShopId : null} notify={setMessage} />
        )}
        {page === "branches" && role === "Barber" && (
          <Branches branches={branches} choose={chooseShop} add={() => setPage("createBranch")}
            retry={() => loadBranches(user, null, true).catch(error => setMessage(error.message))} />
        )}
        {(page === "createBranch" || (page === "manage" && activeShop && !branches.loading)) && role === "Barber" && (
          <Manage key={page === "createBranch" ? "new" : String(branches.activeShopId)}
            owner={owner} selectedShop={page === "manage" ? activeShop : null}
            open={openShop} notify={setMessage} onSaved={savedShop}
            onAddBranch={() => setPage("createBranch")} onChooseBranches={() => setPage("branches")} />
        )}
        {page === "admin" && user?.role === "Admin" && (
          <Catalog key={user.id} owner={user.id} notify={setMessage} />
        )}
      </main>
      <footer>
        K'iin BARBER <span>No importa el lugar, solo importa el talento y el buen servicio.</span>
        <small>Precios en MXN · Pago en el establecimiento</small>
      </footer>
      {auth && (
        <Auth
          close={() => setAuth(false)}
          done={(u) => {
            ++sessionVersion.current;
            rememberAccount(u);
            setUser(u);
            setAuth(false);
            setMessage("Sesión iniciada.");

          }}
        />
      )}
    </>
  );
}

export default App;
