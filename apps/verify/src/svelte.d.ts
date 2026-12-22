// Root tsc sees main.ts import a .svelte file; svelte-check is the real gate
// for component types (npm run check:verify), this only names the module.
declare module "*.svelte" {
  import type { Component } from "svelte";
  const component: Component;
  export default component;
}

declare module "*.css";
