// What: Machine Terminals' frontend entry — registers the Terminals page.
//
// The page is a nav panel whose sidebar replaces the thread list with the
// machines' terminals (src/TerminalSidebar.tsx) and whose body shows the
// selected terminal full-size (src/TerminalPage.tsx), mirroring how the
// thread view pairs its list with a conversation. Live data is in
// src/store.ts; streaming is in src/terminal-socket.ts.
import { definePluginApp } from "@get-bb/plugin-sdk/app";
import { PANEL_PATH } from "./src/shared";
import { TerminalPage, useTerminalPageTitle } from "./src/TerminalPage";
import { TerminalSidebar } from "./src/TerminalSidebar";

export default definePluginApp((app) => {
  app.slots.navPanel({
    id: "terminals",
    title: "Terminals",
    icon: "Terminal",
    path: PANEL_PATH,
    component: TerminalPage,
    experimental_sidebar: TerminalSidebar,
    experimental_usePageTitle: useTerminalPageTitle,
  });
});
