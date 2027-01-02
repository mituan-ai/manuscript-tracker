// 打开页面先显示上次生成的数据，同时让服务器现拉一次，拿到后整页替换。
const week = "日一二三四五六";

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function show(svg, index) {
  const names = svg.dataset.names.split(",");
  const values = svg.dataset.values.split("|").map((row) => row.split(",").map(n => n === "" ? null : Number(n)));
  const days = values[0].length;
  const i = Math.max(0, Math.min(days - 1, index));
  const x0 = Number(svg.dataset.x0);
  const step = Number(svg.dataset.w) / days;
  svg.dataset.index = i;
  const hover = svg.querySelector(".hover");
  hover.setAttribute("x", x0 + i * step);
  hover.setAttribute("width", step);
  hover.classList.add("on");

  const day = new Date(svg.dataset.start + "T00:00:00");
  day.setDate(day.getDate() + i);
  const complete = values.every(row => row[i] !== null);
  const tip = svg.parentElement.querySelector(".tip");
  tip.replaceChildren(element("div", "day", `${day.getMonth() + 1}/${day.getDate()} 周${week[day.getDay()]}`));
  if (complete) {
    const total = values.reduce((sum, row) => sum + row[i], 0);
    const sum = element("div", "sum", total.toLocaleString("en-US"));
    sum.append(element("small", "", "新装"));
    tip.append(sum);
  }
  if (names.length > 1) {
    names.forEach((name, k) => {
      const row = element("p");
      row.append(element("i", name), element("span", "", name), element("b", "", values[k][i]?.toLocaleString("en-US") ?? "缺报"));
      tip.append(row);
    });
  }
  tip.hidden = false;
  const box = svg.parentElement.getBoundingClientRect();
  const scale = svg.getBoundingClientRect().width / svg.viewBox.baseVal.width;
  const x = (x0 + (i + 0.5) * step) * scale;
  const left = x > box.width / 2 ? x - tip.offsetWidth - 12 : x + 12;
  tip.style.left = `${Math.max(0, Math.min(box.width - tip.offsetWidth, left))}px`;
}

function hide(svg) {
  svg.querySelector(".hover").classList.remove("on");
  svg.parentElement.querySelector(".tip").hidden = true;
}

function point(event) {
  const svg = event.target.closest && event.target.closest("svg.chart");
  if (!svg) return;
  const box = svg.getBoundingClientRect();
  const x = ((event.clientX - box.left) / box.width) * svg.viewBox.baseVal.width;
  const days = svg.dataset.values.split("|")[0].split(",").length;
  show(svg, Math.floor(((x - Number(svg.dataset.x0)) / Number(svg.dataset.w)) * days));
}

document.addEventListener("pointermove", point);
document.addEventListener("pointerdown", (event) => {
  document.querySelectorAll("svg.chart").forEach((svg) => {
    if (!svg.contains(event.target)) hide(svg);
  });
  point(event);
});
document.addEventListener("pointerout", (event) => {
  const svg = event.target.closest && event.target.closest("svg.chart");
  if (svg && event.pointerType === "mouse" && !svg.contains(event.relatedTarget)) hide(svg);
});
document.addEventListener("focusin", (event) => {
  if (event.target.matches("svg.chart")) show(event.target, Number(event.target.dataset.index ?? Infinity));
});
document.addEventListener("focusout", (event) => {
  if (event.target.matches("svg.chart")) hide(event.target);
});
document.addEventListener("keydown", (event) => {
  const svg = document.activeElement;
  const move = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
  if (!move || !svg.matches("svg.chart")) return;
  event.preventDefault();
  show(svg, Number(svg.dataset.index) + move);
});

async function refresh() {
  const status = document.getElementById("status");
  const failed = status.dataset.failed;
  document.body.classList.add("refreshing");
  status.textContent = "正在刷新…";
  try {
    const response = await fetch("refresh", { method: "POST", cache: "no-store", signal: AbortSignal.timeout(90000) });
    if (!response.ok) throw new Error();
    const page = new DOMParser().parseFromString(await response.text(), "text/html");
    document.body.replaceWith(document.adoptNode(page.body));
  } catch {
    document.body.classList.remove("refreshing");
    status.textContent = failed;
  }
}

refresh();
