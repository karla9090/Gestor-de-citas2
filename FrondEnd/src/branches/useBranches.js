import { useCallback, useEffect, useRef, useState } from "react";
import { accountList, offlineAccount } from "../pwa/cuentas";
import { managementView, serverId } from "../pwa/gestion";
import { agendaEvent, localRequests, watchQueue } from "../pwa/reservas";
import { branchKey, chooseBranch } from "./branchSelection";

function remember(userId, id) {
  try {
    if (id) localStorage.setItem(branchKey(userId), String(id));
    else localStorage.removeItem(branchKey(userId));
  } catch { /* Storage can be disabled; the in-memory selection still works. */ }
}

export default function useBranches() {
  const [state, setState] = useState({ userId: null, shops: [], activeShopId: null, loading: false, error: "" });
  const requestId = useRef(0);
  const load = useCallback(async (user, preferredId = null, restore = false) => {
    const currentRequest = ++requestId.current;
    setState(previous => previous.userId === user.id ? {...previous,error:""} :
      {userId:user.id,shops:[],activeShopId:null,loading:true,error:""});
    try {
      const saved = await accountList(user.id, "profile");
      const shops = managementView(user.id, null, saved, null, [], localRequests(user.id,"Barber")).shops;
      if (currentRequest !== requestId.current) return null;
      if (restore && !preferredId) {
        try { preferredId = localStorage.getItem(branchKey(user.id)); } catch { /* Optional storage. */ }
      }
      const selection = chooseBranch(shops, preferredId ? serverId(user.id,Number(preferredId)) : null);
      remember(user.id, selection.activeShopId);
      setState({ userId: user.id, shops, activeShopId: selection.activeShopId, loading: false, error: "" });
      return selection;
    } catch (error) {
      if (currentRequest !== requestId.current) return null;
      setState({ userId: user.id, shops: [], activeShopId: null, loading: false, error: error.message });
      throw error;
    }
  }, []);

  const userId = state.userId;
  const activeShopId = state.activeShopId;
  useEffect(() => {
    if (!userId) return;
    function refresh() {
      const user = offlineAccount();
      if (user?.id === userId && user.role === "Barber") load(user,activeShopId,true).catch(() => {});
    }
    const stop = watchQueue(refresh);
    window.addEventListener(agendaEvent,refresh);
    return () => {stop();window.removeEventListener(agendaEvent,refresh);};
  },[userId,activeShopId,load]);

  const select = (id) => {
    const branch = state.shops.find((shop) => shop.id === Number(id));
    if (!branch) return false;
    remember(state.userId, branch.id);
    setState({ ...state, activeShopId: branch.id });
    return true;
  };
  const clear = () => {
    requestId.current++;
    if (state.userId) remember(state.userId, null);
    setState({ userId: null, shops: [], activeShopId: null, loading: false, error: "" });
  };
  return { ...state, load, select, clear };
}
