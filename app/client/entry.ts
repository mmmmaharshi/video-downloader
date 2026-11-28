// Client entry: the home application owns the page. Effect UI mounts the
// Home component into #root via the browser host.
import { BrowserHost } from "@effect/ui/html";
import { Effect, Layer } from "effect";

import "../app.css";
import "@fontsource-variable/geist-pixel/elsh.css";

import { Home } from "../effect-home/home";

const root = document.querySelector<HTMLElement>("#root");

if (!root) {
  throw new Error("Missing root element");
}

const Main = BrowserHost.mount(Home, {}, root);

Layer.launch(Main).pipe(Effect.runFork);
