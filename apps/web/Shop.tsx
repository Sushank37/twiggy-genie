import { money, orderStatus } from "./format";
import { Genie } from "./Genie";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import {
  api,
  useGuestCredential,
  message,
  type Person,
  type Basket,
  type Preview,
  type Receipt,
  type Problem,
} from "./client";
import { Login } from "./Account";
const Settings = lazy(() => import("./Settings"));
import { Bill, Warning, Review, Tracking } from "./Checkout";
import type { Destination } from "./Shell";
import { FoodImage, LoadingState } from "./Brand";
const Discovery = lazy(() =>
  import("./Discovery").then((m) => ({ default: m.Discovery })),
);
const Together = lazy(() => import("./Together"));
type Panel = "login" | "profile" | "cart" | "review" | "history" | "tracking";
export function Shop() {
  const [group, setGroup] = useState(location.hash.startsWith("#together"));
  const [start, seed] = useState("");
  useEffect(() => {
    function route() {
      setGroup(location.hash.startsWith("#together"));
      if (location.hash.startsWith("#together")) browse(false);
    }
    window.addEventListener("hashchange", route);
    return () => window.removeEventListener("hashchange", route);
  }, []);
  const [explore, browse] = useState(false),
    [request, ask] = useState<{ query: string }>();
  const [user, setUser] = useState<Person | null>();
  const [basket, setBasket] = useState<Basket>();
  const [error, fail] = useState<Problem>();
  const [panel, show] = useState<Panel>();
  const [review, setReview] = useState<Preview>();
  const [order, update] = useState<Receipt>();
  const [history, list] = useState<Receipt[]>([]);
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const active = useRef(false);
  const refresh = async () => {
    const latest = await api<Basket>("/cart");
    setBasket((old) => (old && old.version > latest.version ? old : latest));
  };
  useEffect(() => {
    if (user === undefined) return;
    const sync = () => {
      if (!document.hidden && !active.current)
        void refresh().catch((e) => {
          if (message(e).code === "UNAUTHORIZED") fail(message(e));
        });
    };
    const interval = setInterval(sync, 15000);
    window.addEventListener("focus", sync);
    window.addEventListener("online", sync);
    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", sync);
      window.removeEventListener("online", sync);
    };
  }, [user]);
  useEffect(() => {
    if (
      panel === "review" &&
      review &&
      basket &&
      review.version !== basket.version
    ) {
      setReview(undefined);
      show("cart");
      fail({ code: "CART_CHANGED" });
    }
  }, [basket, panel, review]);
  useEffect(() => {
    api<Person>("/auth/me")
      .then(async (person) => {
        setUser(person);
        await refresh();
      })
      .catch(async (e) => {
        if (message(e).code === "UNAUTHORIZED") {
          try {
            const guest = await api<{ token: string }>("/eval/token", {
              city: "Bengaluru",
              budget: 500,
              diet: "veg",
              allergens: [],
            });
            useGuestCredential(guest.token);
            await refresh();
            setUser(null);
          } catch {
            fail({ code: "CONNECTION_ERROR" });
          }
        } else fail(message(e));
      });
  }, []);
  useEffect(() => {
    if (panel) {
      dialog.current?.showModal();
      dialog.current?.scrollTo(0, 0);
    } else {
      dialog.current?.close();
      setReview(undefined);
    }
  }, [panel]);
  const run = async (work: () => Promise<void>) => {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    fail(undefined);
    try {
      await work();
    } catch (e) {
      const detail = message(e);
      fail(detail);
      if (user && panel === "review") {
        show("cart");
        setReview(undefined);
      }
      if (user && detail.code !== "UNAUTHORIZED")
        await refresh().catch(() => {});
      dialog.current?.scrollTo(0, 0);
    } finally {
      setBusy(false);
      active.current = false;
    }
  };
  function open(next?: Panel) {
    if (!active.current) {
      fail(undefined);
      show(next);
    }
  }
  function edit(path: string, body: object, method = "POST") {
    show("cart");
    void run(async () => {
      const result = await api<Basket>(
        path,
        { ...body, expected_cart_version: basket?.version },
        user?.csrf,
        method,
      );
      setBasket(result);
    });
  }
  const historyPage = (page: number) =>
    run(async () => {
      const rows = await api<Receipt[]>("/orders?page=" + page);
      list(page === 1 ? rows : [...history, ...rows]);
      show("history");
    });
  const view = (o: Receipt) => {
    update(o);
    show("tracking");
  };
  const place = () =>
    run(async () => {
      const result = await api<Preview | Receipt>(
        "/orders/place",
        { confirmation_id: review!.confirmation_id },
        user?.csrf,
      );
      if ("stage" in result) {
        setReview(result);
        dialog.current?.scrollTo(0, 0);
      } else {
        setReview(undefined);
        view(result);
        await refresh();
      }
    });
  if (user === undefined)
    return (
      <main className="wrap">
        {error ? (
          <button onClick={() => location.reload()}>Retry connection</button>
        ) : (
          "Opening Twiggy…"
        )}
      </main>
    );
  function historyBack() {
    window.history.replaceState(null, "", location.pathname);
    setGroup(false);
    seed("");
  }
  function go(where: Destination) {
    if (where === "Together") {
      setGroup(true);
      browse(false);
      open();
      if (!location.hash.startsWith("#together")) location.hash = "together";
      return;
    }
    if (where === "Explore" || where === "Genie") {
      if (group) historyBack();
      browse(where === "Explore");
      open();
      return;
    }
    if (where === "Cart") {
      open("cart");
      void run(refresh);
      return;
    }
    if (!user) {
      open("login");
      return;
    }
    if (where === "Orders") void historyPage(1);
    else open("profile");
  }
  const address = user?.addresses.find((a) => a.selected);
  return (
    <>
      {error && !panel && <Warning error={error} />}
      <Genie
        voiceBlocked={!!panel}
        user={user}
        csrf={user?.csrf ?? ""}
        total={basket?.total_inr ?? 0}
        basket={basket}
        refresh={refresh}
        request={request}
        clearRequest={() => ask(undefined)}
        together={group}
        startGroup={(text) => {
          seed(text);
          go("Together");
        }}
        explore={explore || group}
        go={go}
        location={
          (address ? address.label + " · " : "") + (user?.city ?? "Bengaluru")
        }
        hasCart={!!basket?.items.length}
      >
        {group && (
          <Suspense fallback={<LoadingState />}>
            <Together
              user={user}
              start={start}
              login={() => open(user ? "profile" : "login")}
              blocked={!!panel}
            />
          </Suspense>
        )}
        {explore && (
          <Suspense fallback={<LoadingState />}>
            <Discovery
              key={user?.revision ?? "guest"}
              user={user}
              settings={() => go("Profile")}
              ask={(query) => {
                ask({ query });
                browse(false);
              }}
              add={(dish_id, constraints) =>
                user
                  ? edit("/cart/items", { dish_id, constraints })
                  : open("login")
              }
            />
          </Suspense>
        )}
      </Genie>
      <dialog
        className="shopping"
        ref={dialog}
        aria-label="Shopping"
        onCancel={(e) => {
          e.preventDefault();
          open();
        }}
      >
        <div className="panel">
          <button
            className="close"
            aria-label="Close"
            disabled={busy}
            onClick={() => open()}
          >
            <X size={20} />
          </button>
          {error && <Warning error={error} />}
          <div className="flow" inert={busy}>
            <Suspense fallback={<LoadingState />}>
              {panel === "login" && <Login run={run} />}
              {panel === "profile" && user && (
                <Settings
                  user={user}
                  run={run}
                  sync={async () => setUser(await api<Person>("/auth/me"))}
                  changed={async (path, body, method) => {
                    const cart = await api<Basket>(
                      path,
                      body,
                      user.csrf,
                      method,
                    );
                    setBasket(cart);
                    setUser(await api<Person>("/auth/me"));
                    show(cart.items.length ? "cart" : undefined);
                  }}
                />
              )}
            </Suspense>
            {panel === "cart" && basket && (
              <>
                <h2>Your cart</h2>
                {!user && (
                  <p>
                    Guest session · This cart lasts until you reload. Sign in
                    for saved orders.
                  </p>
                )}
                <Bill cart={basket} edit={edit} />
                {basket.items.length > 0 && (
                  <>
                    <button
                      className="primary"
                      disabled={!!basket.reasons.length}
                      onClick={() =>
                        run(async () => {
                          setReview(
                            await api<Preview>(
                              "/orders/preview",
                              { expected_cart_version: basket.version },
                              user?.csrf,
                            ),
                          );
                          show("review");
                        })
                      }
                    >
                      Review order
                    </button>
                    <button
                      onClick={() => {
                        if (
                          window.confirm(
                            "Remove all " +
                              basket.items.reduce((n, x) => n + x.quantity, 0) +
                              " item(s) worth " +
                              money(basket.total_inr) +
                              " from your personal cart?",
                          )
                        )
                          void edit("/cart", {}, "DELETE");
                      }}
                    >
                      Clear cart
                    </button>
                  </>
                )}
                <button onClick={() => open()}>Continue browsing</button>
              </>
            )}
            {panel === "review" && review && (
              <Review
                key={review.stage}
                review={review}
                place={place}
                back={() => open("cart")}
              />
            )}
            {panel === "history" && (
              <>
                <h2>Your orders</h2>
                {!history.length && (
                  <>
                    <p>You haven’t placed an order yet.</p>
                    <button className="primary" onClick={() => go("Genie")}>
                      Find a meal with Genie
                    </button>
                  </>
                )}
                {history.map((o) => (
                  <button
                    key={o.id}
                    className="past"
                    onClick={() =>
                      run(async () =>
                        view(await api<Receipt>("/orders/" + o.id)),
                      )
                    }
                  >
                    {o.items[0] && <FoodImage name={o.items[0].name} />}
                    {o.restaurantName} · {money(o.total_inr)}
                    <p>
                      {new Date(o.createdAt).toLocaleString()} ·{" "}
                      {orderStatus(o.status)}
                    </p>
                  </button>
                ))}
                {!!history.length && history.length % 50 === 0 && (
                  <button onClick={() => historyPage(history.length / 50 + 1)}>
                    Load more
                  </button>
                )}
              </>
            )}
            {panel === "tracking" && order && (
              <>
                <Tracking
                  order={order}
                  update={update}
                  cancel={() =>
                    run(async () =>
                      update(
                        await api<Receipt>(
                          "/orders/" + order.id + "/cancel",
                          {},
                          user?.csrf,
                        ),
                      ),
                    )
                  }
                  reorder={() => edit("/orders/" + order.id + "/reorder", {})}
                />
                <button onClick={() => go("Genie")}>Return to Genie</button>
              </>
            )}
          </div>
          {busy && <p role="status">Updating…</p>}
        </div>
      </dialog>
    </>
  );
}
