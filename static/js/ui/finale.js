import { S, victoryCar } from "../store.js";
import { carLabel, esc } from "../fmt.js";
import { feedDivision, resultsPath, teamStyle } from "./components.js";

export function finale(root) {
  const panel = root.querySelector(".bc__finish");
  let current;
  function clear() {
    current = null;
    panel.replaceChildren();
    root.classList.remove("is-finish");
  }
  function paint() {
    const car = victoryCar();
    if (!car) {
      if (current) {
        clear();
        if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
          document.getElementById("stage").animate([{ opacity: 0 }, { opacity: 1 }], { duration: 750, easing: "ease-out" });
        }
      }
      return false;
    }
    const result = S.latest.race.results, key = result.race_id + "/" + car.name;
    if (current === key) return true;
    clear();
    current = key;
    root.classList.add("is-finish");
    panel.style.cssText = teamStyle(car.color);
    panel.innerHTML = `<div><span class="label">Race winner · Victory lap</span>
      <strong>${esc(carLabel(car.name))}</strong></div>
      <a class="btn btn--team btn--sm" href="${resultsPath(result, feedDivision(S.feed))}">Results ›</a>`;
    return true;
  }
  return { paint, dispose: clear };
}
