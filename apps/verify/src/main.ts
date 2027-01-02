import { mount } from "svelte";
import App from "./App.svelte";
import "./verify.css";

const target = document.getElementById("app");
if (!target) throw new Error("modula verification review has nowhere to mount");

mount(App, { target });
