(function () {
  "use strict";

  // ---------------------------------------------------------------------------
  // 1. Nepal Time & Formatting Helpers
  // ---------------------------------------------------------------------------
  function nepalToday() {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kathmandu",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).format(new Date());
  }

  function nepalMonthStart() {
    return nepalToday().slice(0, 7) + "-01";
  }

  function fmtRs(val) {
    const n = Number(val || 0);
    const sign = n < 0 ? "-" : "";
    const abs = Math.abs(n);
    const formatted = abs.toLocaleString("en-IN", {
      minimumFractionDigits: abs % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2
    });
    return `${sign}Rs. ${formatted}`;
  }

  function escHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function showToast(msg, type = "success") {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.className = `toast ${type}`;
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => {
      el.classList.add("hidden");
    }, 4000);
  }

  function downloadCsv(filename, headers, rows) {
    const escapeCell = (v) => {
      const s = String(v ?? "");
      if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
      return s;
    };
    const lines = [
      headers.map(escapeCell).join(","),
      ...rows.map((r) => r.map(escapeCell).join(","))
    ];
    const blob = new Blob(["\uFEFF" + lines.join("\r\n")], {
      type: "text/csv;charset=utf-8;"
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  // ---------------------------------------------------------------------------
  // 2. Supabase Client Setup
  // ---------------------------------------------------------------------------
  function getCredentials() {
    const cfg = window.LOOKCO_CONFIG || {};
    const url = (cfg.SUPABASE_URL || localStorage.getItem("lookco_sb_url") || "").trim();
    const key = (cfg.SUPABASE_ANON_KEY || localStorage.getItem("lookco_sb_key") || "").trim();
    return { url, key };
  }

  let sb = null;
  function initSupabase() {
    const { url, key } = getCredentials();
    const setupBox = document.getElementById("supabase-setup-box");
    if (!url || !key) {
      setupBox.classList.remove("hidden");
      return false;
    }
    setupBox.classList.add("hidden");
    sb = window.supabase.createClient(url, key);
    return true;
  }

  // ---------------------------------------------------------------------------
  // 3. App State
  // ---------------------------------------------------------------------------
  const state = {
    screen: "dashboard",
    rangeMode: "today",
    customStart: nepalToday(),
    customEnd: nepalToday(),
    products: [],
    purchases: [],
    sales: [],
    expenses: [],
    drawings: [],
    dashboard: null
  };

  function productLabel(p) {
    return p ? `${p.code} — ${p.brand} ${p.model}` : "Unknown";
  }

  function productMap() {
    const m = new Map();
    for (const p of state.products) m.set(p.id, p);
    return m;
  }

  // ---------------------------------------------------------------------------
  // 4. Data Loading
  // ---------------------------------------------------------------------------
  async function loadAllData() {
    const [pRes, purRes, sRes, eRes, dRes] = await Promise.all([
      sb.from("products").select("*").order("code", { ascending: true }),
      sb.from("purchases").select("*").order("purchase_date", { ascending: false }).order("created_at", { ascending: false }),
      sb.from("sales").select("*").order("sale_date", { ascending: false }).order("created_at", { ascending: false }),
      sb.from("expenses").select("*").order("expense_date", { ascending: false }).order("created_at", { ascending: false }),
      sb.from("drawings").select("*").order("drawing_date", { ascending: false }).order("created_at", { ascending: false })
    ]);

    for (const r of [pRes, purRes, sRes, eRes, dRes]) {
      if (r.error) throw r.error;
    }

    state.products = pRes.data || [];
    state.purchases = purRes.data || [];
    state.sales = sRes.data || [];
    state.expenses = eRes.data || [];
    state.drawings = dRes.data || [];

    await loadDashboard();
    renderAll();
  }

  function getActiveDateRange() {
    const today = nepalToday();
    if (state.rangeMode === "today") return { start: today, end: today };
    if (state.rangeMode === "month") return { start: nepalMonthStart(), end: today };
    if (state.rangeMode === "all") return { start: "2000-01-01", end: "2099-12-31" };
    return {
      start: document.getElementById("dash-start").value || today,
      end: document.getElementById("dash-end").value || today
    };
  }

  async function loadDashboard() {
    const { start, end } = getActiveDateRange();
    const { data, error } = await sb.rpc("get_dashboard_summary", {
      p_start_date: start,
      p_end_date: end
    });
    if (error) throw error;
    state.dashboard = data;
  }

  // ---------------------------------------------------------------------------
  // 5. Rendering
  // ---------------------------------------------------------------------------
  function renderAll() {
    renderDashboard();
    renderProducts();
    renderPurchases();
    renderSales();
    renderExpenses();
    renderDrawings();
  }

  function renderDashboard() {
    const d = state.dashboard || {
      sales: 0,
      cogs: 0,
      gross_profit: 0,
      expenses: 0,
      net_profit: 0,
      drawings: 0,
      profit_retained: 0,
      stock_value: 0,
      low_stock_count: 0
    };

    const kpis = [
      { label: "Sales (Net)", value: fmtRs(d.sales), cls: "" },
      { label: "Cost of Goods Sold", value: fmtRs(d.cogs), cls: "" },
      { label: "Gross Profit", value: fmtRs(d.gross_profit), cls: d.gross_profit >= 0 ? "positive" : "negative" },
      { label: "Expenses", value: fmtRs(d.expenses), cls: "" },
      { label: "Net Profit", value: fmtRs(d.net_profit), cls: d.net_profit >= 0 ? "positive" : "negative" },
      { label: "Drawings", value: fmtRs(d.drawings), cls: "" },
      { label: "Profit Retained", value: fmtRs(d.profit_retained), cls: d.profit_retained >= 0 ? "positive" : "negative" },
      { label: "Stock Value at Cost", value: fmtRs(d.stock_value), cls: "" },
      { label: "Low Stock Items", value: String(d.low_stock_count), cls: d.low_stock_count > 0 ? "warn" : "positive" }
    ];

    document.getElementById("kpi-grid").innerHTML = kpis
      .map(
        (k) => `
      <div class="kpi-card">
        <div class="kpi-label">${escHtml(k.label)}</div>
        <div class="kpi-value ${k.cls}">${escHtml(k.value)}</div>
      </div>`
      )
      .join("");

    const lowItems = state.products.filter((p) => Number(p.quantity) <= Number(p.low_stock_level));
    const tbody = document.getElementById("low-stock-tbody");
    if (!lowItems.length) {
      tbody.innerHTML = `<tr><td colspan="6" class="empty-state">All products are above low-stock levels.</td></tr>`;
      return;
    }
    tbody.innerHTML = lowItems
      .map(
        (p) => `
      <tr>
        <td><strong>${escHtml(p.code)}</strong></td>
        <td>${escHtml(p.brand)} ${escHtml(p.model)}</td>
        <td>${escHtml(p.type)}</td>
        <td class="num"><span class="badge badge-low">${p.quantity}</span></td>
        <td class="num">${p.low_stock_level}</td>
        <td class="num">${fmtRs(p.cost_price)}</td>
      </tr>`
      )
      .join("");
  }

  function renderProducts() {
    const q = (document.getElementById("product-search").value || "").trim().toLowerCase();
    const list = q
      ? state.products.filter((p) =>
          [p.code, p.brand, p.model, p.type, p.origin, p.quality]
            .join(" ")
            .toLowerCase()
            .includes(q)
        )
      : state.products;

    const tbody = document.getElementById("products-tbody");
    if (!list.length) {
      tbody.innerHTML = `<tr><td colspan="12" class="empty-state">No products found.</td></tr>`;
      return;
    }
    tbody.innerHTML = list
      .map((p) => {
        const isLow = Number(p.quantity) <= Number(p.low_stock_level);
        return `
      <tr>
        <td><strong>${escHtml(p.code)}</strong></td>
        <td>${escHtml(p.brand)}</td>
        <td>${escHtml(p.model)}</td>
        <td>${escHtml(p.type)}</td>
        <td><span class="badge badge-neutral">${escHtml(p.origin)}</span></td>
        <td><span class="badge badge-neutral">${escHtml(p.quality)}</span></td>
        <td class="num">${fmtRs(p.cost_price)}</td>
        <td class="num">${fmtRs(p.selling_price)}</td>
        <td class="num">${p.opening_stock}</td>
        <td class="num"><span class="badge ${isLow ? "badge-low" : "badge-ok"}">${p.quantity}</span></td>
        <td class="num">${p.low_stock_level}</td>
        <td>
          <button class="btn btn-sm" onclick="window._app.editProduct('${p.id}')">Edit</button>
          <button class="btn btn-sm btn-danger" onclick="window._app.deleteProduct('${p.id}')">Del</button>
        </td>
      </tr>`;
      })
      .join("");
  }

  function renderPurchases() {
    const pMap = productMap();
    const tbody = document.getElementById("purchases-tbody");
    if (!state.purchases.length) {
      tbody.innerHTML = `<tr><td colspan="7" class="empty-state">No purchases recorded yet.</td></tr>`;
      return;
    }
    tbody.innerHTML = state.purchases
      .map((r) => {
        const prod = pMap.get(r.product_id);
        return `
      <tr>
        <td>${escHtml(r.purchase_date)}</td>
        <td>${escHtml(r.supplier)}</td>
        <td>${escHtml(productLabel(prod))}</td>
        <td class="num">${r.quantity}</td>
        <td class="num">${fmtRs(r.unit_cost)}</td>
        <td class="num">${fmtRs(r.total_cost)}</td>
        <td>
          <button class="btn btn-sm" onclick="window._app.editPurchase('${r.id}')">Edit</button>
          <button class="btn btn-sm btn-danger" onclick="window._app.deletePurchase('${r.id}')">Del</button>
        </td>
      </tr>`;
      })
      .join("");
  }

  function renderSales() {
    const pMap = productMap();
    const tbody = document.getElementById("sales-tbody");
    if (!state.sales.length) {
      tbody.innerHTML = `<tr><td colspan="9" class="empty-state">No sales recorded yet.</td></tr>`;
      return;
    }
    tbody.innerHTML = state.sales
      .map((r) => {
        const prod = pMap.get(r.product_id);
        const gp = Number(r.net_amount) - Number(r.total_cost);
        return `
      <tr>
        <td>${escHtml(r.sale_date)}</td>
        <td>${escHtml(productLabel(prod))}</td>
        <td class="num">${r.quantity}</td>
        <td class="num">${fmtRs(r.selling_price)}</td>
        <td class="num">${fmtRs(r.discount)}</td>
        <td class="num">${fmtRs(r.net_amount)}</td>
        <td class="num">${fmtRs(r.total_cost)}</td>
        <td class="num"><strong>${fmtRs(gp)}</strong></td>
        <td>
          <button class="btn btn-sm" onclick="window._app.editSale('${r.id}')">Edit</button>
          <button class="btn btn-sm btn-danger" onclick="window._app.deleteSale('${r.id}')">Del</button>
        </td>
      </tr>`;
      })
      .join("");
  }

  function renderExpenses() {
    const tbody = document.getElementById("expenses-tbody");
    if (!state.expenses.length) {
      tbody.innerHTML = `<tr><td colspan="5" class="empty-state">No expenses recorded yet.</td></tr>`;
      return;
    }
    tbody.innerHTML = state.expenses
      .map(
        (r) => `
      <tr>
        <td>${escHtml(r.expense_date)}</td>
        <td>${escHtml(r.category)}</td>
        <td class="num">${fmtRs(r.amount)}</td>
        <td class="note-cell">${escHtml(r.note)}</td>
        <td>
          <button class="btn btn-sm" onclick="window._app.editExpense('${r.id}')">Edit</button>
          <button class="btn btn-sm btn-danger" onclick="window._app.deleteExpense('${r.id}')">Del</button>
        </td>
      </tr>`
      )
      .join("");
  }

  function renderDrawings() {
    const pMap = productMap();
    const tbody = document.getElementById("drawings-tbody");
    if (!state.drawings.length) {
      tbody.innerHTML = `<tr><td colspan="7" class="empty-state">No drawings recorded yet.</td></tr>`;
      return;
    }
    tbody.innerHTML = state.drawings
      .map((r) => {
        const isProd = r.drawing_type === "product";
        const detail = isProd ? productLabel(pMap.get(r.product_id)) : "Cash Drawing";
        return `
      <tr>
        <td>${escHtml(r.drawing_date)}</td>
        <td><span class="badge ${isProd ? "badge-warn" : "badge-neutral"}">${escHtml(r.drawing_type)}</span></td>
        <td>${escHtml(detail)}</td>
        <td class="num">${isProd ? r.quantity : "-"}</td>
        <td class="num">${fmtRs(r.total_value)}</td>
        <td class="note-cell">${escHtml(r.note)}</td>
        <td>
          <button class="btn btn-sm" onclick="window._app.editDrawing('${r.id}')">Edit</button>
          <button class="btn btn-sm btn-danger" onclick="window._app.deleteDrawing('${r.id}')">Del</button>
        </td>
      </tr>`;
      })
      .join("");
  }

  // ---------------------------------------------------------------------------
  // 6. Modal & CRUD Handlers
  // ---------------------------------------------------------------------------
  let modalSubmitHandler = null;

  function openModal(title, bodyHtml, onSubmit) {
    document.getElementById("modal-title").textContent = title;
    document.getElementById("modal-body").innerHTML = bodyHtml;
    modalSubmitHandler = onSubmit;
    document.getElementById("modal-backdrop").classList.remove("hidden");
  }

  function closeModal() {
    document.getElementById("modal-backdrop").classList.add("hidden");
    document.getElementById("modal-body").innerHTML = "";
    modalSubmitHandler = null;
  }

  function productOptionsHtml(selectedId) {
    if (!state.products.length) {
      return `<option value="">-- Add a product first --</option>`;
    }
    return state.products
      .map(
        (p) =>
          `<option value="${p.id}" ${p.id === selectedId ? "selected" : ""}>${escHtml(
            `${p.code} — ${p.brand} ${p.model} (Stock: ${p.quantity}, Cost: ${fmtRs(p.cost_price)})`
          )}</option>`
      )
      .join("");
  }

  // --- Products ---
  function openProductModal(item = null) {
    const isEdit = !!item;
    openModal(
      isEdit ? "Edit Product" : "Add Product",
      `
      <div class="form-grid">
        <div class="form-group">
          <label>Code *</label>
          <input name="code" type="text" required value="${escHtml(item?.code || "")}" placeholder="FRM-001" />
        </div>
        <div class="form-group">
          <label>Brand *</label>
          <input name="brand" type="text" required value="${escHtml(item?.brand || "")}" placeholder="Ray-Ban" />
        </div>
        <div class="form-group">
          <label>Model *</label>
          <input name="model" type="text" required value="${escHtml(item?.model || "")}" placeholder="RB5154" />
        </div>
        <div class="form-group">
          <label>Type *</label>
          <input name="type" type="text" required value="${escHtml(item?.type || "Frame")}" placeholder="Frame / Sunglasses / Lens" />
        </div>
        <div class="form-group">
          <label>Origin *</label>
          <select name="origin">
            <option value="local" ${item?.origin === "local" ? "selected" : ""}>Local</option>
            <option value="international" ${!item || item?.origin === "international" ? "selected" : ""}>International</option>
          </select>
        </div>
        <div class="form-group">
          <label>Quality *</label>
          <select name="quality">
            <option value="standard" ${!item || item?.quality === "standard" ? "selected" : ""}>Standard</option>
            <option value="premium" ${item?.quality === "premium" ? "selected" : ""}>Premium</option>
            <option value="luxury" ${item?.quality === "luxury" ? "selected" : ""}>Luxury</option>
          </select>
        </div>
        <div class="form-group">
          <label>${isEdit ? "Opening Cost Price (Rs.)" : "Cost Price (Rs.)"}</label>
          <input name="cost_price" type="number" step="0.01" min="0" required value="${item ? item.opening_cost : 0}" />
        </div>
        <div class="form-group">
          <label>Selling Price (Rs.)</label>
          <input name="selling_price" type="number" step="0.01" min="0" required value="${item ? item.selling_price : 0}" />
        </div>
        <div class="form-group">
          <label>Opening Stock</label>
          <input name="opening_stock" type="number" step="1" min="0" required value="${item ? item.opening_stock : 0}" />
        </div>
        <div class="form-group">
          <label>Low-Stock Level</label>
          <input name="low_stock_level" type="number" step="1" min="0" required value="${item ? item.low_stock_level : 5}" />
        </div>
      </div>`,
      async (fd) => {
        const { error } = await sb.rpc("save_product", {
          p_id: item?.id || null,
          p_code: fd.get("code"),
          p_brand: fd.get("brand"),
          p_model: fd.get("model"),
          p_type: fd.get("type"),
          p_origin: fd.get("origin"),
          p_quality: fd.get("quality"),
          p_cost_price: Number(fd.get("cost_price")),
          p_selling_price: Number(fd.get("selling_price")),
          p_opening_stock: parseInt(fd.get("opening_stock"), 10),
          p_low_stock_level: parseInt(fd.get("low_stock_level"), 10)
        });
        if (error) throw error;
        showToast(isEdit ? "Product updated" : "Product added");
        await loadAllData();
      }
    );
  }

  // --- Purchases ---
  function openPurchaseModal(item = null) {
    if (!state.products.length) {
      showToast("Please add a product first.", "error");
      return;
    }
    const isEdit = !!item;
    openModal(
      isEdit ? "Edit Purchase" : "Add Purchase",
      `
      <div class="form-grid">
        <div class="form-group">
          <label>Date (Nepal Time) *</label>
          <input name="purchase_date" type="date" required value="${item?.purchase_date || nepalToday()}" />
        </div>
        <div class="form-group">
          <label>Supplier *</label>
          <input name="supplier" type="text" required value="${escHtml(item?.supplier || "")}" placeholder="Supplier name" />
        </div>
        <div class="form-group full">
          <label>Product *</label>
          <select name="product_id" required>${productOptionsHtml(item?.product_id)}</select>
        </div>
        <div class="form-group">
          <label>Quantity *</label>
          <input name="quantity" type="number" step="1" min="1" required value="${item?.quantity || 1}" />
        </div>
        <div class="form-group">
          <label>Unit Cost (Rs.) *</label>
          <input name="unit_cost" type="number" step="0.01" min="0" required value="${item?.unit_cost ?? 0}" />
        </div>
      </div>`,
      async (fd) => {
        const { error } = await sb.rpc("save_purchase", {
          p_id: item?.id || null,
          p_purchase_date: fd.get("purchase_date"),
          p_supplier: fd.get("supplier"),
          p_product_id: fd.get("product_id"),
          p_quantity: parseInt(fd.get("quantity"), 10),
          p_unit_cost: Number(fd.get("unit_cost"))
        });
        if (error) throw error;
        showToast(isEdit ? "Purchase updated" : "Purchase recorded");
        await loadAllData();
      }
    );
  }

  // --- Sales ---
  function openSaleModal(item = null) {
    if (!state.products.length) {
      showToast("Please add a product first.", "error");
      return;
    }
    const isEdit = !!item;
    const defaultProd = item ? state.products.find((p) => p.id === item.product_id) : state.products[0];
    openModal(
      isEdit ? "Edit Sale" : "Add Sale",
      `
      <div class="form-grid">
        <div class="form-group">
          <label>Date (Nepal Time) *</label>
          <input name="sale_date" type="date" required value="${item?.sale_date || nepalToday()}" />
        </div>
        <div class="form-group">
          <label>Quantity *</label>
          <input name="quantity" type="number" step="1" min="1" required value="${item?.quantity || 1}" />
        </div>
        <div class="form-group full">
          <label>Product *</label>
          <select id="sale-product-select" name="product_id" required>${productOptionsHtml(item?.product_id || defaultProd?.id)}</select>
        </div>
        <div class="form-group">
          <label>Selling Price (Rs. per unit) *</label>
          <input id="sale-price-input" name="selling_price" type="number" step="0.01" min="0" required value="${item ? item.selling_price : (defaultProd?.selling_price ?? 0)}" />
        </div>
        <div class="form-group">
          <label>Discount (Rs. total)</label>
          <input name="discount" type="number" step="0.01" min="0" required value="${item?.discount ?? 0}" />
        </div>
      </div>`,
      async (fd) => {
        const { error } = await sb.rpc("save_sale", {
          p_id: item?.id || null,
          p_sale_date: fd.get("sale_date"),
          p_product_id: fd.get("product_id"),
          p_quantity: parseInt(fd.get("quantity"), 10),
          p_selling_price: Number(fd.get("selling_price")),
          p_discount: Number(fd.get("discount"))
        });
        if (error) throw error;
        showToast(isEdit ? "Sale updated" : "Sale recorded");
        await loadAllData();
      }
    );

    if (!isEdit) {
      const sel = document.getElementById("sale-product-select");
      const priceInp = document.getElementById("sale-price-input");
      sel.addEventListener("change", () => {
        const p = state.products.find((x) => x.id === sel.value);
        if (p) priceInp.value = p.selling_price;
      });
    }
  }

  // --- Expenses ---
  function openExpenseModal(item = null) {
    const isEdit = !!item;
    openModal(
      isEdit ? "Edit Expense" : "Add Expense",
      `
      <div class="form-grid">
        <div class="form-group">
          <label>Date (Nepal Time) *</label>
          <input name="expense_date" type="date" required value="${item?.expense_date || nepalToday()}" />
        </div>
        <div class="form-group">
          <label>Amount (Rs.) *</label>
          <input name="amount" type="number" step="0.01" min="0" required value="${item?.amount ?? 0}" />
        </div>
        <div class="form-group full">
          <label>Category *</label>
          <input name="category" type="text" required value="${escHtml(item?.category || "")}" placeholder="Rent / Salary / Utilities / Marketing" />
        </div>
        <div class="form-group full">
          <label>Note</label>
          <textarea name="note" rows="2" placeholder="Optional details">${escHtml(item?.note || "")}</textarea>
        </div>
      </div>`,
      async (fd) => {
        const payload = {
          expense_date: fd.get("expense_date"),
          category: String(fd.get("category")).trim(),
          amount: Number(fd.get("amount")),
          note: String(fd.get("note") || "").trim()
        };
        const { error } = isEdit
          ? await sb.from("expenses").update(payload).eq("id", item.id)
          : await sb.from("expenses").insert(payload);
        if (error) throw error;
        showToast(isEdit ? "Expense updated" : "Expense added");
        await loadAllData();
      }
    );
  }

  // --- Drawings ---
  function openDrawingModal(item = null) {
    const isEdit = !!item;
    const initialType = item?.drawing_type || "cash";
    openModal(
      isEdit ? "Edit Drawing" : "Add Drawing",
      `
      <div class="form-grid">
        <div class="form-group">
          <label>Date (Nepal Time) *</label>
          <input name="drawing_date" type="date" required value="${item?.drawing_date || nepalToday()}" />
        </div>
        <div class="form-group">
          <label>Drawing Type *</label>
          <select id="drawing-type-select" name="drawing_type">
            <option value="cash" ${initialType === "cash" ? "selected" : ""}>Cash</option>
            <option value="product" ${initialType === "product" ? "selected" : ""}>Product (at Cost)</option>
          </select>
        </div>
        <div id="drawing-cash-wrap" class="form-group full ${initialType === "cash" ? "" : "hidden"}">
          <label>Cash Amount (Rs.) *</label>
          <input id="drawing-cash-input" name="cash_amount" type="number" step="0.01" min="0" value="${item?.cash_amount ?? 0}" />
        </div>
        <div id="drawing-prod-wrap" class="form-group full ${initialType === "product" ? "" : "hidden"}">
          <label>Product *</label>
          <select id="drawing-prod-select" name="product_id">${productOptionsHtml(item?.product_id)}</select>
        </div>
        <div id="drawing-qty-wrap" class="form-group full ${initialType === "product" ? "" : "hidden"}">
          <label>Quantity *</label>
          <input id="drawing-qty-input" name="quantity" type="number" step="1" min="0" value="${item?.quantity ?? 1}" />
        </div>
        <div class="form-group full">
          <label>Note</label>
          <textarea name="note" rows="2" placeholder="Owner drawing note">${escHtml(item?.note || "")}</textarea>
        </div>
      </div>`,
      async (fd) => {
        const dtype = fd.get("drawing_type");
        if (dtype === "product" && !state.products.length) {
          throw new Error("Please add a product first.");
        }
        const { error } = await sb.rpc("save_drawing", {
          p_id: item?.id || null,
          p_drawing_date: fd.get("drawing_date"),
          p_drawing_type: dtype,
          p_cash_amount: dtype === "cash" ? Number(fd.get("cash_amount")) : 0,
          p_product_id: dtype === "product" ? fd.get("product_id") : null,
          p_quantity: dtype === "product" ? parseInt(fd.get("quantity"), 10) : 0,
          p_note: String(fd.get("note") || "")
        });
        if (error) throw error;
        showToast(isEdit ? "Drawing updated" : "Drawing recorded");
        await loadAllData();
      }
    );

    const typeSel = document.getElementById("drawing-type-select");
    const cashWrap = document.getElementById("drawing-cash-wrap");
    const prodWrap = document.getElementById("drawing-prod-wrap");
    const qtyWrap = document.getElementById("drawing-qty-wrap");
    typeSel.addEventListener("change", () => {
      const isProd = typeSel.value === "product";
      cashWrap.classList.toggle("hidden", isProd);
      prodWrap.classList.toggle("hidden", !isProd);
      qtyWrap.classList.toggle("hidden", !isProd);
    });
  }

  // Expose row actions cleanly
  window._app = {
    editProduct: (id) => openProductModal(state.products.find((x) => x.id === id)),
    deleteProduct: async (id) => {
      if (!confirm("Delete this product? (Products with purchases, sales, or drawings cannot be deleted.)")) return;
      try {
        const { error } = await sb.from("products").delete().eq("id", id);
        if (error) throw error;
        showToast("Product deleted");
        await loadAllData();
      } catch (err) {
        showToast(err.message || "Could not delete product", "error");
      }
    },
    editPurchase: (id) => openPurchaseModal(state.purchases.find((x) => x.id === id)),
    deletePurchase: async (id) => {
      if (!confirm("Delete this purchase? Stock and weighted average cost will be recalculated.")) return;
      try {
        const { error } = await sb.rpc("delete_purchase", { p_id: id });
        if (error) throw error;
        showToast("Purchase deleted");
        await loadAllData();
      } catch (err) {
        showToast(err.message || "Could not delete purchase", "error");
      }
    },
    editSale: (id) => openSaleModal(state.sales.find((x) => x.id === id)),
    deleteSale: async (id) => {
      if (!confirm("Delete this sale? Stock will be restored.")) return;
      try {
        const { error } = await sb.rpc("delete_sale", { p_id: id });
        if (error) throw error;
        showToast("Sale deleted");
        await loadAllData();
      } catch (err) {
        showToast(err.message || "Could not delete sale", "error");
      }
    },
    editExpense: (id) => openExpenseModal(state.expenses.find((x) => x.id === id)),
    deleteExpense: async (id) => {
      if (!confirm("Delete this expense?")) return;
      try {
        const { error } = await sb.from("expenses").delete().eq("id", id);
        if (error) throw error;
        showToast("Expense deleted");
        await loadAllData();
      } catch (err) {
        showToast(err.message || "Could not delete expense", "error");
      }
    },
    editDrawing: (id) => openDrawingModal(state.drawings.find((x) => x.id === id)),
    deleteDrawing: async (id) => {
      if (!confirm("Delete this drawing?")) return;
      try {
        const { error } = await sb.rpc("delete_drawing", { p_id: id });
        if (error) throw error;
        showToast("Drawing deleted");
        await loadAllData();
      } catch (err) {
        showToast(err.message || "Could not delete drawing", "error");
      }
    }
  };

  // ---------------------------------------------------------------------------
  // 7. Wire UI Events & Boot
  // ---------------------------------------------------------------------------
  document.getElementById("save-cfg-btn").addEventListener("click", () => {
    const url = document.getElementById("cfg-url").value.trim();
    const key = document.getElementById("cfg-key").value.trim();
    if (!url || !key) {
      showToast("Enter both Project URL and Publishable (anon) Key.", "error");
      return;
    }
    localStorage.setItem("lookco_sb_url", url);
    localStorage.setItem("lookco_sb_key", key);
    initSupabase();
    showToast("Supabase connected. Please sign in.");
  });

  document.getElementById("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!sb && !initSupabase()) {
      showToast("Connect Supabase first.", "error");
      return;
    }
    const email = document.getElementById("login-email").value.trim();
    const password = document.getElementById("login-password").value;
    try {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw error;
    } catch (err) {
      showToast(err.message || "Login failed", "error");
    }
  });

  document.getElementById("logout-btn").addEventListener("click", async () => {
    if (sb) await sb.auth.signOut();
  });

  // Navigation Tabs
  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".nav-tab").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const target = btn.dataset.screen;
      state.screen = target;
      document.querySelectorAll(".screen").forEach((s) => s.classList.add("hidden"));
      document.getElementById(`screen-${target}`).classList.remove("hidden");
    });
  });

  // Dashboard Filters
  document.querySelectorAll(".pill-btn[data-range]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      document.querySelectorAll(".pill-btn[data-range]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.rangeMode = btn.dataset.range;
      const customBox = document.getElementById("custom-date-inputs");
      customBox.classList.toggle("hidden", state.rangeMode !== "custom");
      if (state.rangeMode !== "custom") {
        try {
          await loadDashboard();
          renderDashboard();
        } catch (err) {
          showToast(err.message, "error");
        }
      }
    });
  });

  document.getElementById("dash-apply-btn").addEventListener("click", async () => {
    try {
      await loadDashboard();
      renderDashboard();
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  // Search
  document.getElementById("product-search").addEventListener("input", renderProducts);

  // Add Buttons
  document.getElementById("add-product-btn").addEventListener("click", () => openProductModal());
  document.getElementById("add-purchase-btn").addEventListener("click", () => openPurchaseModal());
  document.getElementById("add-sale-btn").addEventListener("click", () => openSaleModal());
  document.getElementById("add-expense-btn").addEventListener("click", () => openExpenseModal());
  document.getElementById("add-drawing-btn").addEventListener("click", () => openDrawingModal());

  // Modal Form
  document.getElementById("modal-close-btn").addEventListener("click", closeModal);
  document.getElementById("modal-cancel-btn").addEventListener("click", closeModal);
  document.getElementById("modal-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!modalSubmitHandler) return;
    const btn = document.getElementById("modal-save-btn");
    btn.disabled = true;
    try {
      await modalSubmitHandler(new FormData(e.target));
      closeModal();
    } catch (err) {
      showToast(err.message || "Action failed", "error");
    } finally {
      btn.disabled = false;
    }
  });

  // CSV Exports
  document.getElementById("export-lowstock-csv").addEventListener("click", () => {
    const low = state.products.filter((p) => Number(p.quantity) <= Number(p.low_stock_level));
    downloadCsv(
      `lookco-low-stock-${nepalToday()}.csv`,
      ["Code", "Brand", "Model", "Type", "Quantity", "Low Stock Level", "Cost Price (NPR)"],
      low.map((p) => [p.code, p.brand, p.model, p.type, p.quantity, p.low_stock_level, p.cost_price])
    );
  });

  document.getElementById("export-products-csv").addEventListener("click", () => {
    downloadCsv(
      `lookco-products-${nepalToday()}.csv`,
      ["Code", "Brand", "Model", "Type", "Origin", "Quality", "Cost Price", "Selling Price", "Opening Stock", "Quantity", "Low Stock Level"],
      state.products.map((p) => [
        p.code, p.brand, p.model, p.type, p.origin, p.quality,
        p.cost_price, p.selling_price, p.opening_stock, p.quantity, p.low_stock_level
      ])
    );
  });

  document.getElementById("export-purchases-csv").addEventListener("click", () => {
    const pMap = productMap();
    downloadCsv(
      `lookco-purchases-${nepalToday()}.csv`,
      ["Date", "Supplier", "Product Code", "Brand", "Model", "Quantity", "Unit Cost", "Total Cost"],
      state.purchases.map((r) => {
        const p = pMap.get(r.product_id);
        return [r.purchase_date, r.supplier, p?.code || "", p?.brand || "", p?.model || "", r.quantity, r.unit_cost, r.total_cost];
      })
    );
  });

  document.getElementById("export-sales-csv").addEventListener("click", () => {
    const pMap = productMap();
    downloadCsv(
      `lookco-sales-${nepalToday()}.csv`,
      ["Date", "Product Code", "Brand", "Model", "Quantity", "Selling Price", "Discount", "Net Sale", "Cost (COGS)", "Gross Profit"],
      state.sales.map((r) => {
        const p = pMap.get(r.product_id);
        const gp = (Number(r.net_amount) - Number(r.total_cost)).toFixed(2);
        return [r.sale_date, p?.code || "", p?.brand || "", p?.model || "", r.quantity, r.selling_price, r.discount, r.net_amount, r.total_cost, gp];
      })
    );
  });

  document.getElementById("export-expenses-csv").addEventListener("click", () => {
    downloadCsv(
      `lookco-expenses-${nepalToday()}.csv`,
      ["Date", "Category", "Amount", "Note"],
      state.expenses.map((r) => [r.expense_date, r.category, r.amount, r.note])
    );
  });

  document.getElementById("export-drawings-csv").addEventListener("click", () => {
    const pMap = productMap();
    downloadCsv(
      `lookco-drawings-${nepalToday()}.csv`,
      ["Date", "Type", "Product Code", "Quantity", "Value (NPR)", "Note"],
      state.drawings.map((r) => {
        const p = r.product_id ? pMap.get(r.product_id) : null;
        return [r.drawing_date, r.drawing_type, p?.code || "", r.drawing_type === "product" ? r.quantity : "", r.total_value, r.note];
      })
    );
  });

  // Boot
  document.getElementById("nepal-date-badge").textContent = `Nepal: ${nepalToday()}`;
  document.getElementById("dash-start").value = nepalMonthStart();
  document.getElementById("dash-end").value = nepalToday();

  function handleSession(session) {
    const authView = document.getElementById("auth-view");
    const appView = document.getElementById("app-view");
    if (session?.user) {
      authView.classList.add("hidden");
      appView.classList.remove("hidden");
      document.getElementById("current-user-email").textContent = session.user.email || "";
      loadAllData().catch((err) => showToast(err.message || "Failed to load data", "error"));
    } else {
      appView.classList.add("hidden");
      authView.classList.remove("hidden");
    }
  }

  if (initSupabase()) {
    sb.auth.getSession().then(({ data }) => handleSession(data.session));
    sb.auth.onAuthStateChange((_event, session) => handleSession(session));
  }
})();
