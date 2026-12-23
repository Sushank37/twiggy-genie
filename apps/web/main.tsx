import { Component, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { MotionConfig } from "framer-motion";
import "@fontsource-variable/plus-jakarta-sans/wght.css";
import "@fontsource-variable/inter/wght.css";
import "./style.css";
import "./genie.css";
import { Shop } from "./Shop";
class Boundary extends Component<{ children: ReactNode }> {
  state = { broken: false };
  static getDerivedStateFromError() {
    return { broken: true };
  }
  render() {
    return this.state.broken ? (
      <main className="empty">
        <h1>Something went wrong</h1>
        <p>Reload to check your cart and orders.</p>
        <button className="primary" onClick={() => location.reload()}>
          Reload Twiggy
        </button>
      </main>
    ) : (
      this.props.children
    );
  }
}
createRoot(document.getElementById("root")!).render(
  <Boundary>
    <MotionConfig reducedMotion="user">
      <Shop />
    </MotionConfig>
  </Boundary>,
);
