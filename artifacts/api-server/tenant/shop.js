"use strict";
const admin = location.pathname.startsWith("/admin");
const by = (id) => document.getElementById(id);
const main = document.querySelector("main"),
  nav = document.querySelector("nav");
let user,
  store,
  current,
  busy = false;
const actions = {
  catalog: "المتجر",
  orders: "الطلبات",
  deposits: "الإيداعات",
  wallet: "المحفظة",
  notifications: "الإشعارات",
  stock: "المنتجات",
  categories: "الأقسام",
  providers: "المزودون",
  branding: "الإعدادات",
  customers: "المستخدمون",
  team: "الفريق",
  "payment-methods": "طرق الدفع",
  login: "تسجيل الدخول",
  register: "حساب جديد",
};
const states = {
  wait: "قيد التنفيذ",
  accept: "تم التنفيذ",
  reject: "مرفوض",
  approved: "مقبول",
  rejected: "مرفوض",
  pending: "قيد المراجعة",
  purchase: "شراء",
  opening: "افتتاحي",
  refund: "استرداد",
  deposit: "إيداع",
  adjustment: "تسوية",
};
function put(parent, tag, text) {
  const element = document.createElement(tag);
  if (text != null) element.textContent = String(text);
  parent.append(element);
  return element;
}
function message(text) {
  by("flash").textContent = text;
}
async function task(fn) {
  if (busy) return;
  busy = true;
  main.inert = nav.inert = by("identity").inert = true;
  message("جارٍ التحميل…");
  try {
    await fn();
    if (by("flash").textContent === "جارٍ التحميل…") message("");
  } catch (error) {
    message(error.message);
    if (error.status === 401 && user) {
      user = null;
      header();
      login(false);
    }
  } finally {
    busy = false;
    main.inert = nav.inert = by("identity").inert = false;
  }
}
function button(parent, text, fn) {
  const b = put(parent, "button", text);
  b.type = "button";
  b.onclick = () => task(fn);
  return b;
}
async function api(path, body, key) {
  const response = await fetch("/api/" + path, {
    method: body ? "POST" : "GET",
    credentials: "same-origin",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      ...(key ? { "Idempotency-Key": key } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || data == null) {
    const errors = {
      401: "تحقق من بيانات الدخول أو أعد تسجيل الدخول",
      403: "الإجراء غير متاح لهذا الحساب",
      404: "المورد غير متاح",
      409: "تحقق من البيانات والرصيد قبل المحاولة مجددًا",
      429: "تجاوزت عدد المحاولات. حاول لاحقًا",
    };
    throw Object.assign(
      new Error(data?.error || errors[response.status] || "تعذر إتمام العملية"),
      { status: response.status },
    );
  }
  return data;
}
function form(parent, title, fields, submit) {
  const f = put(parent, "form");
  for (const [
    key,
    label,
    type = "text",
    value = "",
    optional = false,
  ] of fields) {
    const l = put(f, "label", label);
    const i = put(l, Array.isArray(type) ? "select" : "input");
    i.name = key;
    i.required = !optional;
    if (Array.isArray(type)) {
      i.add(new Option("اختر من القائمة", ""));
      for (const item of type) i.add(new Option(item.name, item.value));
    } else i.type = type;
    i.value = value;
    if (type === "number") {
      i.min = "0.00000001";
      i.step = "0.00000001";
    }
    if (type === "password")
      i.autocomplete =
        title === actions.login ? "current-password" : "new-password";
  }
  put(f, "button", title).type = "submit";
  f.onsubmit = (e) => {
    e.preventDefault();
    task(() => submit(Object.fromEntries(new FormData(f))));
  };
  return f;
}
const prefix = admin ? "admin/" : "";
function login(register) {
  current = register ? "register" : "login";
  main.replaceChildren();
  const box = put(main, "section");
  box.className = "auth";
  put(box, "h1", admin ? "دخول إدارة المتجر" : actions[current]);
  const fields = register
    ? [
        ["username", "اسم المستخدم"],
        ["email", "البريد الإلكتروني", "email"],
      ]
    : [
        [
          admin ? "username" : "login",
          admin ? "اسم المستخدم" : "البريد أو اسم المستخدم",
        ],
      ];
  fields.push([
    "password",
    register ? "كلمة المرور • 8 محارف على الأقل" : "كلمة المرور",
    "password",
  ]);
  form(box, actions[current], fields, async (data) => {
    await api(admin ? "admin/login" : "auth/" + current, data);
    await start();
  });
  if (!admin)
    button(box, register ? actions.login : actions.register, () =>
      login(!register),
    ).className = "quiet";
}
function header() {
  const brand = by("brand"),
    account = by("identity");
  brand.replaceChildren();
  account.replaceChildren();
  nav.replaceChildren();
  const profile = store.branding || {};
  if (profile.image?.startsWith("https://"))
    put(brand, "img").src = profile.image;
  else put(brand, "b", "✦");
  document.title = (profile.name || store.name) + (admin ? " • الإدارة" : "");
  put(brand, "strong", document.title);
  if (/^#[a-f0-9]{6}$/i.test(profile.accent))
    document.documentElement.style.setProperty("--accent", profile.accent);
  if (user) {
    put(account, "span", user.username);
    button(account, "خروج", async () => {
      await api(admin ? "admin/logout" : "auth/logout", {});
      user = null;
      await start();
    });
  } else if (!admin) button(account, actions.login, () => login(false));
  const links = admin
    ? user
      ? [
          "orders",
          "deposits",
          "categories",
          "stock",
          "payment-methods",
          "providers",
          "customers",
          "team",
          "branding",
        ].filter((k) =>
          k === "team"
            ? user.role === "owner"
            : user.permissions.includes(actions[k]),
        )
      : []
    : user
      ? ["catalog", "wallet", "orders", "deposits", "notifications"]
      : ["catalog"];
  for (const key of links)
    button(nav, actions[key], () => view(key)).dataset.page = key;
  return links[0];
}
async function start() {
  store = await api("shop");
  user = await api(prefix + "me").catch((e) => {
    if (e.status === 401) return null;
    throw e;
  });
  const page = header();
  if (!user && admin) return login(false);
  if (page) return view(page);
  main.replaceChildren();
  put(main, "p", "لا توجد صلاحيات مفعلة لهذا الحساب");
}
function row(parent, ...fields) {
  const r = put(parent, "article");
  fields.forEach((v, i) => {
    if (v !== undefined && v !== null && v !== "")
      put(r, i ? "span" : "strong", v);
  });
  return r;
}
const money = (n) =>
  Number(n).toLocaleString("en-US", { maximumFractionDigits: 8 }) + " USD";
const date = (s) => new Date(s).toLocaleString("ar");
function empty(parent) {
  put(parent, "p", "لا توجد بيانات بعد");
}
async function catalog() {
  const [categories, products] = await Promise.all([
    api("categories"),
    api("products"),
  ]);
  const bar = put(main, "div");
  bar.className = "filters";
  const search = put(bar, "input");
  search.placeholder = "ابحث عن منتج";
  search.type = "search";
  const select = put(bar, "select");
  select.add(new Option("كل الأقسام", ""));
  const active = categories.filter((c) => c.active);
  for (const c of active) select.add(new Option(c.name, c.id));
  const grid = put(main, "div");
  grid.className = "grid";
  const show = () => {
    grid.replaceChildren();
    for (const product of products) {
      if (
        !active.some((c) => c.id === product.categoryId) ||
        (select.value && select.value !== product.categoryId) ||
        !product.name.toLowerCase().includes(search.value.trim().toLowerCase())
      )
        continue;
      const box = put(grid, "section");
      if (product.image?.startsWith("https://"))
        put(box, "img").src = product.image;
      put(box, "small", product.categoryName);
      put(box, "h2", product.name);
      put(box, "b", money(product.priceUsd));
      if (product.description) put(box, "p", product.description);
      if (!store.features?.buy || product.params?.length > 1) {
        put(box, "p", "الشراء غير متاح حاليًا");
        continue;
      }
      if (!user) {
        button(box, "دخول للشراء", () => login(false));
        continue;
      }
      const fields = [];
      if (!product.isSingleQuantity)
        fields.push(["quantity", "الكمية", "number", product.minQty || 1]);
      if (product.params?.length)
        fields.push(["userIdentifier", product.params[0]]);
      const purchase = form(box, "شراء", fields, async (data) => {
        const quantity = Number(data.quantity || 1);
        if (!Number.isSafeInteger(quantity) || quantity < 1)
          throw Error("أدخل كمية صحيحة");
        if (
          !confirm(
            "تأكيد شراء " +
              product.name +
              " • " +
              money(quantity * product.priceUsd) +
              " قبل خصم العضوية؟",
          )
        )
          return;
        const body = {
          ...data,
          quantity,
          expectedPrice: product.priceUsd,
          productId: Number(product.id),
        };
        const storage = "purchase:" + user.id + ":" + product.id;
        const prior = JSON.parse(sessionStorage.getItem(storage) || "null");
        const signature = JSON.stringify(body);
        const key =
          prior?.signature === signature ? prior.key : crypto.randomUUID();
        sessionStorage.setItem(storage, JSON.stringify({ signature, key }));
        const order = await api("orders", body, key);
        sessionStorage.removeItem(storage);
        await view("orders");
        message("تم استلام الطلب رقم " + order.id);
      });
      if (purchase.elements.quantity) {
        purchase.elements.quantity.step = 1;
        purchase.elements.quantity.min = product.minQty || 1;
        if (product.maxQty) purchase.elements.quantity.max = product.maxQty;
      }
    }
    if (!grid.children.length) empty(grid);
  };
  search.oninput = select.onchange = show;
  show();
}
async function change(path, data) {
  await api("admin/" + path, data);
  if (path === "branding") {
    store = await api("shop");
    header();
  }
  await view(current);
  message("تم حفظ التغيير");
}
async function manage(page) {
  const name = ["name", "الاسم"],
    image = ["image", "رابط الصورة HTTPS • اختياري", "url", "", true];
  if (page === "branding") {
    const p = store.branding || {};
    form(
      main,
      "حفظ الهوية",
      [
        ["name", "اسم المتجر", "text", p.name || store.name],
        ["image", "رابط الشعار HTTPS", "url", p.image || "", true],
        ["accent", "اللون المميز", "color", p.accent || "#e2b971"],
      ],
      (data) => change(page, data),
    );
    return;
  }
  const list = await api("admin/" + page);
  if (page === "stock") {
    const categories = (await api("categories"))
      .filter((c) => c.active)
      .map((c) => ({ name: c.name, value: c.id }));
    if (categories.length)
      form(
        main,
        "إضافة حزمة يدوية",
        [
          name,
          ["category", "القسم", categories],
          ["price", "السعر بالدولار", "number"],
          ["param", "اسم الحقل المطلوب من العميل • اختياري", "text", "", true],
          image,
        ],
        (data) =>
          change("products", { ...data, category: Number(data.category) }),
      );
    else put(main, "p", "أنشئ قسمًا نشطًا أولًا");
  }
  if (page === "categories")
    form(main, "إضافة قسم", [name, image], (d) => change(page, d));
  if (page === "providers") {
    put(
      main,
      "p",
      "السجل للتنظيم فقط. الاتصال بمزوّد خارجي يتطلب إعدادًا منفصلًا.",
    );
    form(main, "إضافة سجل مزوّد", [name], (d) => change(page, d));
  }
  if (page === "payment-methods")
    form(
      main,
      "إضافة وسيلة يدوية",
      [name, ["code", "رمز لاتيني فريد"], ["instructions", "تعليمات التحويل"]],
      (d) => change(page, d),
    );
  for (const item of list) {
    const active = item.available ?? item.active;
    const r = row(
      main,
      item.name || item.username,
      "#" + item.id,
      item.code,
      item.role === "owner" ? "مالك" : item.role === "staff" ? "موظف" : "",
      page === "stock" ? money(item.final_unit_price ?? item.price_usd) : "",
      active === undefined ? "" : active ? "نشط" : "متوقف",
    );
    if (["categories", "stock", "providers", "payment-methods"].includes(page))
      button(r, active ? "إيقاف" : "تفعيل", () =>
        change((page === "stock" ? "products" : page) + "/" + item.id, {
          active: !active,
        }),
      );
  }
  if (!list.length) empty(main);
}
async function view(page) {
  current = page;
  for (const b of nav.children)
    b.className = b.dataset.page === page ? "selected" : "";
  main.replaceChildren();
  put(main, "h1", actions[page]);
  if (page === "catalog") return catalog();
  if (admin && !["deposits", "orders"].includes(page)) return manage(page);
  const data = await api(prefix + page);
  if (page === "wallet") {
    row(main, "الرصيد", money(data.balance_usd), data.balance_syp + " SYP");
    for (const entry of data.entries)
      row(
        main,
        states[entry.kind] || entry.kind,
        entry.amount + " " + entry.currency,
        "الرصيد بعد الحركة " + entry.balance_after,
        date(entry.created_at),
      );
    return;
  }
  if (page === "notifications") {
    for (const n of data)
      row(main, n.title || "إشعار", n.content, date(n.created_at));
    if (!data.length) empty(main);
    return;
  }
  const deposits = page === "deposits";
  if (deposits && !admin && store.features?.deposit) {
    const methods = await api("payment-methods");
    for (const m of methods)
      row(
        main,
        m.name,
        m.instructions,
        m.wallet_address,
        "الحد الأدنى " + money(m.min_amount),
      );
    if (methods.length)
      form(
        main,
        "إرسال للمراجعة",
        [
          [
            "method",
            "طريقة التحويل",
            methods.map((m) => ({ name: m.name, value: m.code })),
          ],
          ["amountUsd", "المبلغ بالدولار", "number"],
          ["transactionId", "مرجع التحويل"],
        ],
        async (d) => {
          await api("deposits", { ...d, currency: "USD" });
          await view(page);
          message("تم إرسال الإيداع للمراجعة");
        },
      );
  }
  if (!data.length) empty(main);
  for (const item of data) {
    const r = row(
      main,
      "#" + item.id,
      admin ? "عميل " + item.user_id : "",
      deposits
        ? item.method
        : "منتج " + item.product_id + " × " + item.quantity,
      item.transaction_id || item.user_identifier,
      money(item.amount_usd ?? item.total_usd),
      states[item.status] || item.status,
      date(item.created_at),
    );
    if (admin && item.status === (deposits ? "pending" : "wait")) {
      for (const [label, status] of [
        ["اعتماد", deposits ? "approved" : "accept"],
        ["رفض", deposits ? "rejected" : "reject"],
      ])
        button(r, label, async () => {
          if (confirm(label + " العملية رقم " + item.id + "؟"))
            await change(page + "/" + item.id + "/status", { status });
        });
    }
  }
}
task(start);
