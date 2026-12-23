import { money, diet } from "./format";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  UsersRound,
  Compass,
  Sparkles,
  ReceiptText,
  MessageCircle,
  SquarePen,
  PanelLeft,
  Settings2,
  ShoppingBag,
  MapPin,
  Moon,
  Sun,
  Monitor,
  ChevronDown,
  Menu,
  Trash2,
  Pencil,
  LogIn,
  X,
} from "lucide-react";
import { Brand } from "./Brand";
import type { Person } from "./client";
export type Destination =
  "Genie" | "Together" | "Explore" | "Orders" | "Profile" | "Cart";
export type Layout = {
  user: Person | null;
  total: number;
  together?: boolean;
  explore: boolean;
  go: (page: Destination) => void;
  children: ReactNode;
  hasCart: boolean;
  location: string;
};
type Nav = Layout & {
  rows: { title: string; id: string }[];
  current?: string;
  pick: (id?: string) => void;
  manage: (remove: boolean) => void;
  busy: boolean;
  newChat: () => void;
  hideCart: boolean;
  toggleCart: () => void;
};
export function Shell(p: Nav) {
  const [compact, shrink] = useState(false),
    [theme, setTheme] = useState(
      () => localStorage.getItem("twiggy-theme") || "system",
    ),
    [offline, setOffline] = useState(!navigator.onLine);
  const menu = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("twiggy-theme", theme);
  }, [theme]);
  useEffect(() => {
    const change = () => setOffline(!navigator.onLine);
    window.addEventListener("online", change);
    window.addEventListener("offline", change);
    return () => {
      window.removeEventListener("online", change);
      window.removeEventListener("offline", change);
    };
  }, []);
  const go = (page: Destination) => {
    menu.current?.close();
    p.go(page);
  };
  const profile = p.user?.account;
  const navigation = (mobile: boolean) => (
    <nav aria-label={mobile ? "Mobile" : "Main"}>
      {(
        [
          ["Genie", Sparkles],
          ["Explore", Compass],
          ...(!mobile ? ([["Together", UsersRound]] as const) : []),
          ["Orders", ReceiptText],
          ...(mobile
            ? ([
                ["Cart", ShoppingBag],
                ["Profile", Settings2],
              ] as const)
            : []),
        ] as const
      ).map(([name, Icon]) => (
        <button
          key={name}
          aria-label={name}
          aria-current={
            (
              p.together
                ? name === "Together"
                : p.explore
                  ? name === "Explore"
                  : name === "Genie"
            )
              ? "page"
              : undefined
          }
          onClick={() => go(name)}
          title={name}
        >
          <Icon />
          {name}
        </button>
      ))}
    </nav>
  );
  const rail = (
    <>
      <div className="row">
        <Brand />
        <button
          className="icon collapse"
          aria-label="Toggle sidebar"
          onClick={() => shrink(!compact)}
        >
          <PanelLeft />
        </button>
        <button
          aria-label="Close menu"
          className="icon smallOnly"
          onClick={() => menu.current?.close()}
        >
          <X />
        </button>
      </div>
      <button
        className="new"
        title="New conversation"
        aria-label="New conversation"
        disabled={p.busy}
        onClick={() => {
          menu.current?.close();
          p.newChat();
        }}
      >
        <SquarePen />
        <span>New conversation</span>
      </button>
      {navigation(false)}
      <div className="recent">
        <h3>Recent chats</h3>
        {p.rows
          .filter((r) => r.title !== "New conversation")
          .map((r) => (
            <button
              key={r.id}
              disabled={p.busy}
              aria-current={p.current === r.id && !p.explore}
              title={r.title}
              onClick={() => {
                menu.current?.close();
                p.pick(r.id);
              }}
            >
              <MessageCircle />
              <span>{r.title}</span>
            </button>
          ))}
        {!p.rows.some((r) => r.title !== "New conversation") && (
          <p>Your conversations will appear here.</p>
        )}
      </div>
      <div className="account">
        <div className="theme" aria-label="Appearance" role="group">
          {(
            [
              ["light", Sun],
              ["dark", Moon],
              ["system", Monitor],
            ] as const
          ).map(([t, Icon]) => (
            <button
              key={t}
              title={t + " theme"}
              aria-label={t + " theme"}
              aria-pressed={theme === t}
              onClick={() => setTheme(t)}
            >
              <Icon />
            </button>
          ))}
        </div>
        <button
          className="identity"
          aria-label={profile ? "Profile" : "Sign in"}
          onClick={() => go("Profile")}
        >
          {profile ? <b>{profile.fullName[0]}</b> : <LogIn />}
          <span>{profile?.fullName || "Sign in"}</span>
          <Settings2 />
        </button>
      </div>
    </>
  );
  return (
    <div className={"shell" + (compact ? " compact" : "")}>
      <aside className="rail">{rail}</aside>
      <dialog ref={menu} className="drawer" aria-label="Conversation history">
        {rail}
        {p.current && !p.explore && (
          <div className="row">
            <button disabled={p.busy} onClick={() => p.manage(false)}>
              <Pencil /> Rename
            </button>
            <button disabled={p.busy} onClick={() => p.manage(true)}>
              <Trash2 /> Delete
            </button>
          </div>
        )}
      </dialog>
      <section className="workspace">
        <header className="bar">
          <button
            className="icon smallOnly"
            aria-label="Menu"
            onClick={() => menu.current?.showModal()}
          >
            <Menu />
          </button>
          <button className="location" onClick={() => go("Profile")}>
            <MapPin />
            <span>{p.location}</span>
            <ChevronDown size={15} />
          </button>
          {!p.explore &&
            p.rows.some(
              (r) => r.id === p.current && r.title !== "New conversation",
            ) && (
              <div className="manage">
                <button
                  disabled={p.busy}
                  aria-label="Rename conversation"
                  onClick={() => p.manage(false)}
                >
                  <Pencil />
                </button>
                <button
                  disabled={p.busy}
                  aria-label="Delete conversation"
                  onClick={() => p.manage(true)}
                >
                  <Trash2 />
                </button>
              </div>
            )}
          <div className="spacer" />
          {profile ? (
            <button className="profileLink" onClick={() => go("Profile")}>
              <span
                className={
                  "dot " +
                  (p.user!.diet === "nonveg"
                    ? "nonveg"
                    : p.user!.diet === "eggetarian"
                      ? "egg"
                      : "veg")
                }
              />
              {diet(p.user!.diet)} · {money(p.user!.budget)}
            </button>
          ) : (
            <button className="smallOnly" onClick={() => go("Profile")}>
              Sign in
            </button>
          )}
          <button
            className="bag"
            aria-label={"Cart · " + money(p.total)}
            onClick={() => go("Cart")}
          >
            <ShoppingBag />
            <span>Cart · </span>
            {money(p.total)}
          </button>
          {p.hasCart && !p.explore && (
            <button
              className="icon collapse"
              aria-label={p.hideCart ? "Show live cart" : "Hide live cart"}
              onClick={p.toggleCart}
            >
              <PanelLeft style={{ transform: "rotate(180deg)" }} />
            </button>
          )}
        </header>
        {offline && (
          <div role="alert" className="warning">
            Offline. Reconnect to check the latest cart and order status.
          </div>
        )}
        {p.children}
        {navigation(true)}
      </section>
    </div>
  );
}
