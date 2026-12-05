(function () {
  const state = {
    admin: null,
    storage: null,
    categories: [],
    products: [],
    admins: [],
    editingProductId: null,
    editingCategoryId: null,
    searchQuery: '',
    categoryFilter: 'all',
  };

  const els = {
    loginView: document.getElementById('loginView'),
    dashboardView: document.getElementById('dashboardView'),
    loginForm: document.getElementById('loginForm'),
    loginUsername: document.getElementById('loginUsername'),
    loginPassword: document.getElementById('loginPassword'),
    togglePassBtn: document.getElementById('togglePassBtn'),
    loginError: document.getElementById('loginError'),
    loginSubmitBtn: document.getElementById('loginSubmitBtn'),
    adminWelcome: document.getElementById('adminWelcome'),
    logoutBtn: document.getElementById('logoutBtn'),
    cloudStorageNotice: document.getElementById('cloudStorageNotice'),

    statActiveProducts: document.getElementById('statActiveProducts'),
    statTotalProducts: document.getElementById('statTotalProducts'),
    statCategories: document.getElementById('statCategories'),
    statSaludProducts: document.getElementById('statSaludProducts'),
    statModaProducts: document.getElementById('statModaProducts'),

    wsTabs: document.querySelectorAll('.ws-tab'),
    tabProducts: document.getElementById('tabProducts'),
    tabCategories: document.getElementById('tabCategories'),
    tabAdmins: document.getElementById('tabAdmins'),

    productForm: document.getElementById('productForm'),
    productFormTitle: document.getElementById('productFormTitle'),
    prodId: document.getElementById('prodId'),
    prodName: document.getElementById('prodName'),
    prodPrice: document.getElementById('prodPrice'),
    prodCategory: document.getElementById('prodCategory'),
    prodAudience: document.getElementById('prodAudience'),
    prodBadge: document.getElementById('prodBadge'),
    prodImageFile: document.getElementById('prodImageFile'),
    prodImageUrl: document.getElementById('prodImageUrl'),
    prodImagePreview: document.getElementById('prodImagePreview'),
    uploadStatus: document.getElementById('uploadStatus'),
    prodDescription: document.getElementById('prodDescription'),
    prodActive: document.getElementById('prodActive'),
    prodFeatured: document.getElementById('prodFeatured'),
    prodSaveBtn: document.getElementById('prodSaveBtn'),
    prodCancelEditBtn: document.getElementById('prodCancelEditBtn'),

    adminSearchInput: document.getElementById('adminSearchInput'),
    adminCategoryFilter: document.getElementById('adminCategoryFilter'),
    adminProductList: document.getElementById('adminProductList'),

    categoryForm: document.getElementById('categoryForm'),
    catFormTitle: document.getElementById('catFormTitle'),
    catId: document.getElementById('catId'),
    catName: document.getElementById('catName'),
    catGroup: document.getElementById('catGroup'),
    catDesc: document.getElementById('catDesc'),
    catSaveBtn: document.getElementById('catSaveBtn'),
    catCancelEditBtn: document.getElementById('catCancelEditBtn'),
    adminCategoryList: document.getElementById('adminCategoryList'),

    newAdminForm: document.getElementById('newAdminForm'),
    newAdminDisplay: document.getElementById('newAdminDisplay'),
    newAdminUsername: document.getElementById('newAdminUsername'),
    newAdminPassword: document.getElementById('newAdminPassword'),
    newAdminPasswordConfirm: document.getElementById('newAdminPasswordConfirm'),
    newAdminSaveBtn: document.getElementById('newAdminSaveBtn'),
    adminUsersList: document.getElementById('adminUsersList'),

    toast: document.getElementById('toast'),
  };

  let toastTimer = null;

  function showToast(message, isError = false) {
    els.toast.textContent = message;
    els.toast.classList.toggle('error', isError);
    els.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.classList.remove('show');
    }, 3200);
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatPrice(value) {
    return '$' + (Number(value) || 0).toLocaleString('es-CO');
  }

  async function api(url, options = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401 && state.admin) {
        showLogin();
      }
      throw new Error(data.error || 'Ocurrió un error inesperado.');
    }
    return data;
  }

  function showLogin() {
    state.admin = null;
    els.dashboardView.classList.add('hidden');
    els.loginView.classList.remove('hidden');
  }

  function showDashboard(admin, storage) {
    state.admin = admin;
    state.storage = storage || state.storage;
    els.adminWelcome.textContent = `Hola, ${admin.display_name || admin.username}`;
    els.loginView.classList.add('hidden');
    els.dashboardView.classList.remove('hidden');

    if (state.storage && state.storage.isVercel && !state.storage.persistentOnCloud) {
      els.cloudStorageNotice.innerHTML =
        '<strong>Modo demostración en Vercel:</strong> Para que los nuevos productos, categorías y administradores se guarden de forma permanente en la nube, configura las variables <code>TURSO_DATABASE_URL</code> y <code>TURSO_AUTH_TOKEN</code> en Vercel.';
      els.cloudStorageNotice.classList.remove('hidden');
    } else {
      els.cloudStorageNotice.classList.add('hidden');
    }
  }

  async function refreshData() {
    const [catData, prodData, adminData] = await Promise.all([
      api('/api/categories'),
      api('/api/products?all=1'),
      api('/api/admins'),
    ]);
    state.categories = catData.categories || [];
    state.products = prodData.products || [];
    state.admins = adminData.admins || [];

    renderStats();
    renderCategorySelects();
    renderCategoryList();
    renderProductList();
    renderAdminUsersList();
  }

  function renderStats() {
    const active = state.products.filter((p) => p.active === 1);
    const salud = active.filter((p) => p.section_group === 'salud');
    const moda = active.filter((p) => p.section_group === 'moda');

    els.statActiveProducts.textContent = String(active.length);
    els.statTotalProducts.textContent = `${state.products.length} registrados en total`;
    els.statCategories.textContent = String(state.categories.length);
    els.statSaludProducts.textContent = String(salud.length);
    els.statModaProducts.textContent = String(moda.length);
  }

  function renderCategorySelects() {
    const currentProdCat = els.prodCategory.value;
    els.prodCategory.innerHTML = state.categories
      .map((c) => {
        const wa = c.section_group === 'salud' ? '313 344 6721' : '313 612 6191';
        return `<option value="${c.id}">${escapeHtml(c.name)} (WA ${wa})</option>`;
      })
      .join('');

    if (currentProdCat && state.categories.some((c) => String(c.id) === String(currentProdCat))) {
      els.prodCategory.value = currentProdCat;
    }

    const currentFilter = els.adminCategoryFilter.value || 'all';
    els.adminCategoryFilter.innerHTML = [
      '<option value="all">Todas las categorías</option>',
      ...state.categories.map(
        (c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`
      ),
    ].join('');
    els.adminCategoryFilter.value = currentFilter;
  }

  function renderProductList() {
    const q = state.searchQuery.trim().toLowerCase();
    const filtered = state.products.filter((p) => {
      if (state.categoryFilter !== 'all' && String(p.category_id) !== String(state.categoryFilter)) {
        return false;
      }
      if (q) {
        const hay = `${p.name} ${p.description} ${p.category_name} ${p.audience}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      els.adminProductList.innerHTML =
        '<p style="color: var(--muted); text-align: center; padding: 2rem;">No hay productos que coincidan con el filtro.</p>';
      return;
    }

    els.adminProductList.innerHTML = filtered
      .map((p) => {
        const waDisplay = p.section_group === 'salud' ? '313 344 6721' : '313 612 6191';
        return `
          <div class="admin-product-row">
            <img src="${escapeHtml(p.image_url || '/assets/logo.jpg')}" alt="${escapeHtml(p.name)}" onerror="this.src='/assets/logo.jpg'" />
            <div class="admin-product-info">
              <h4>${escapeHtml(p.name)}</h4>
              <div class="admin-meta-badges">
                <span class="tag tag-gold">${formatPrice(p.price)}</span>
                <span class="tag tag-green">${escapeHtml(p.category_name)}</span>
                <span class="tag tag-muted">WA ${waDisplay}</span>
                ${p.audience ? `<span class="tag tag-muted">${escapeHtml(p.audience)}</span>` : ''}
                <span class="tag ${p.active ? 'tag-green' : 'tag-muted'}">${p.active ? 'Visible' : 'Oculto'}</span>
              </div>
            </div>
            <div class="admin-row-actions">
              <button type="button" class="btn btn-outline btn-sm" data-edit-prod="${p.id}">Editar</button>
              <button type="button" class="btn btn-outline btn-sm" data-toggle-prod="${p.id}">
                ${p.active ? 'Ocultar' : 'Mostrar'}
              </button>
              <button type="button" class="btn btn-danger btn-sm" data-delete-prod="${p.id}">Eliminar</button>
            </div>
          </div>
        `;
      })
      .join('');

    els.adminProductList.querySelectorAll('[data-edit-prod]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const prod = state.products.find((p) => p.id === Number(btn.dataset.editProd));
        if (prod) startProductEdit(prod);
      });
    });

    els.adminProductList.querySelectorAll('[data-toggle-prod]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const prod = state.products.find((p) => p.id === Number(btn.dataset.toggleProd));
        if (!prod) return;
        try {
          await api(`/api/products/${prod.id}`, {
            method: 'PUT',
            body: JSON.stringify({ active: !prod.active }),
          });
          showToast(prod.active ? 'Producto ocultado de la tienda.' : 'Producto visible nuevamente.');
          await refreshData();
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });

    els.adminProductList.querySelectorAll('[data-delete-prod]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const prod = state.products.find((p) => p.id === Number(btn.dataset.deleteProd));
        if (!prod) return;
        if (!confirm(`¿Seguro que deseas eliminar "${prod.name}"?`)) return;
        try {
          await api(`/api/products/${prod.id}`, { method: 'DELETE' });
          if (state.editingProductId === prod.id) resetProductForm();
          showToast('Producto eliminado.');
          await refreshData();
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });
  }

  function renderCategoryList() {
    els.adminCategoryList.innerHTML = state.categories
      .map((cat) => {
        const wa = cat.section_group === 'salud' ? '313 344 6721 (Vitaminas & Gym)' : '313 612 6191 (Moda & Accesorios)';
        return `
          <div class="category-row">
            <div>
              <h4>${escapeHtml(cat.name)}</h4>
              <p>${escapeHtml(cat.description || 'Sin descripción')}</p>
              <div class="admin-meta-badges">
                <span class="tag tag-green">WhatsApp ${wa}</span>
                <span class="tag tag-gold">${cat.product_count || 0} productos activos</span>
              </div>
            </div>
            <div class="admin-row-actions">
              <button type="button" class="btn btn-outline btn-sm" data-edit-cat="${cat.id}">Editar</button>
              <button type="button" class="btn btn-danger btn-sm" data-delete-cat="${cat.id}">Eliminar</button>
            </div>
          </div>
        `;
      })
      .join('');

    els.adminCategoryList.querySelectorAll('[data-edit-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cat = state.categories.find((c) => c.id === Number(btn.dataset.editCat));
        if (cat) startCategoryEdit(cat);
      });
    });

    els.adminCategoryList.querySelectorAll('[data-delete-cat]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const cat = state.categories.find((c) => c.id === Number(btn.dataset.deleteCat));
        if (!cat) return;
        if (!confirm(`¿Seguro que deseas eliminar la categoría "${cat.name}"?`)) return;
        try {
          await api(`/api/categories/${cat.id}`, { method: 'DELETE' });
          if (state.editingCategoryId === cat.id) resetCategoryForm();
          showToast('Categoría eliminada.');
          await refreshData();
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });
  }

  function startProductEdit(prod) {
    state.editingProductId = prod.id;
    els.productFormTitle.textContent = 'Editar Producto';
    els.prodSaveBtn.textContent = 'Actualizar Producto';
    els.prodCancelEditBtn.classList.remove('hidden');

    els.prodId.value = String(prod.id);
    els.prodName.value = prod.name;
    els.prodPrice.value = String(prod.price);
    els.prodCategory.value = String(prod.category_id);
    els.prodAudience.value = prod.audience || '';
    els.prodBadge.value = prod.badge || '';
    els.prodImageUrl.value = prod.image_url || '';
    els.prodImagePreview.src = prod.image_url || '/assets/logo.jpg';
    els.prodDescription.value = prod.description || '';
    els.prodActive.checked = Boolean(prod.active);
    els.prodFeatured.checked = Boolean(prod.featured);
    els.uploadStatus.textContent = 'Puedes subir una nueva imagen para reemplazar la actual.';

    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function resetProductForm() {
    state.editingProductId = null;
    els.productForm.reset();
    els.prodId.value = '';
    els.prodActive.checked = true;
    els.prodFeatured.checked = false;
    els.prodImagePreview.src = '/assets/logo.jpg';
    els.prodImageUrl.value = '';
    els.uploadStatus.textContent = 'Sube una foto JPG, PNG o WEBP (máx. 6 MB)';
    els.productFormTitle.textContent = 'Agregar Nuevo Producto';
    els.prodSaveBtn.textContent = 'Guardar Producto';
    els.prodCancelEditBtn.classList.add('hidden');
  }

  function startCategoryEdit(cat) {
    state.editingCategoryId = cat.id;
    els.catFormTitle.textContent = 'Editar Categoría';
    els.catSaveBtn.textContent = 'Actualizar Categoría';
    els.catCancelEditBtn.classList.remove('hidden');

    els.catId.value = String(cat.id);
    els.catName.value = cat.name;
    els.catGroup.value = cat.section_group;
    els.catDesc.value = cat.description || '';
  }

  function resetCategoryForm() {
    state.editingCategoryId = null;
    els.categoryForm.reset();
    els.catId.value = '';
    els.catFormTitle.textContent = 'Nueva Categoría';
    els.catSaveBtn.textContent = 'Guardar Categoría';
    els.catCancelEditBtn.classList.add('hidden');
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('No se pudo leer el archivo seleccionado.'));
      reader.readAsDataURL(file);
    });
  }

  function compressImageDataUrl(dataUrl, mimeType) {
    return new Promise((resolve) => {
      if (mimeType === 'image/gif' || dataUrl.length < 320 * 1024) {
        resolve(dataUrl);
        return;
      }
      const img = new Image();
      img.onload = () => {
        const maxSide = 960;
        let { width, height } = img;
        if (width > maxSide || height > maxSide) {
          const ratio = Math.min(maxSide / width, maxSide / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        const outMime = mimeType === 'image/png' ? 'image/png' : 'image/jpeg';
        const compressed = canvas.toDataURL(outMime, 0.85);
        resolve(compressed.length < dataUrl.length ? compressed : dataUrl);
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });
  }

  function renderAdminUsersList() {
    els.adminUsersList.innerHTML = state.admins
      .map((adm) => {
        const isCurrent = state.admin && Number(adm.id) === Number(state.admin.id);
        return `
          <div class="category-row">
            <div>
              <h4>${escapeHtml(adm.display_name || adm.username)}</h4>
              <div class="admin-meta-badges">
                <span class="tag tag-green">Usuario: ${escapeHtml(adm.username)}</span>
                ${isCurrent ? '<span class="tag tag-gold">Sesión actual</span>' : ''}
              </div>
            </div>
            <div class="admin-row-actions">
              ${
                isCurrent
                  ? ''
                  : `<button type="button" class="btn btn-danger btn-sm" data-delete-admin="${adm.id}">Eliminar</button>`
              }
            </div>
          </div>
        `;
      })
      .join('');

    els.adminUsersList.querySelectorAll('[data-delete-admin]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const adm = state.admins.find((a) => a.id === Number(btn.dataset.deleteAdmin));
        if (!adm) return;
        if (!confirm(`¿Seguro que deseas eliminar al administrador "${adm.username}"?`)) return;
        try {
          await api(`/api/admins/${adm.id}`, { method: 'DELETE' });
          showToast('Administrador eliminado.');
          await refreshData();
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });
  }

  function bindEvents() {
    els.togglePassBtn.addEventListener('click', () => {
      const isPass = els.loginPassword.type === 'password';
      els.loginPassword.type = isPass ? 'text' : 'password';
      els.togglePassBtn.textContent = isPass ? 'Ocultar' : 'Ver';
    });

    document.querySelectorAll('[data-toggle-target]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const input = document.getElementById(btn.dataset.toggleTarget);
        if (!input) return;
        const isPass = input.type === 'password';
        input.type = isPass ? 'text' : 'password';
        btn.textContent = isPass ? 'Ocultar' : 'Ver';
      });
    });

    els.loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      els.loginError.classList.add('hidden');
      els.loginSubmitBtn.disabled = true;
      els.loginSubmitBtn.textContent = 'Ingresando...';
      try {
        const data = await api('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({
            username: els.loginUsername.value,
            password: els.loginPassword.value,
          }),
        });
        els.loginPassword.value = '';
        showDashboard(data.admin, data.storage);
        await refreshData();
        showToast(`¡Bienvenido(a), ${data.admin.display_name}!`);
      } catch (err) {
        els.loginError.textContent = err.message;
        els.loginError.classList.remove('hidden');
      } finally {
        els.loginSubmitBtn.disabled = false;
        els.loginSubmitBtn.textContent = 'Ingresar al Panel';
      }
    });

    els.logoutBtn.addEventListener('click', async () => {
      try {
        await api('/api/auth/logout', { method: 'POST' });
      } catch {
        // ignore
      }
      showLogin();
    });

    els.wsTabs.forEach((tab) => {
      tab.addEventListener('click', () => {
        const target = tab.dataset.tab;
        els.wsTabs.forEach((t) => t.classList.toggle('active', t === tab));
        els.tabProducts.classList.toggle('hidden', target !== 'products');
        els.tabCategories.classList.toggle('hidden', target !== 'categories');
        els.tabAdmins.classList.toggle('hidden', target !== 'admins');
      });
    });

    els.prodImageFile.addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      if (file.size > 10 * 1024 * 1024) {
        showToast('La imagen supera el límite de 10 MB.', true);
        els.prodImageFile.value = '';
        return;
      }

      els.uploadStatus.textContent = 'Optimizando y subiendo imagen...';
      try {
        const rawDataUrl = await readFileAsDataUrl(file);
        const dataUrl = await compressImageDataUrl(rawDataUrl, file.type);
        const uploaded = await api('/api/upload', {
          method: 'POST',
          body: JSON.stringify({ filename: file.name, dataUrl }),
        });
        els.prodImageUrl.value = uploaded.url;
        els.prodImagePreview.src = uploaded.url;
        els.uploadStatus.textContent = 'Imagen subida correctamente.';
        showToast('Imagen lista para guardar.');
      } catch (err) {
        els.uploadStatus.textContent = err.message;
        showToast(err.message, true);
      }
    });

    els.prodImageUrl.addEventListener('input', () => {
      const val = els.prodImageUrl.value.trim();
      els.prodImagePreview.src = val || '/assets/logo.jpg';
    });

    els.productForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {
        name: els.prodName.value.trim(),
        price: Number(els.prodPrice.value),
        category_id: Number(els.prodCategory.value),
        audience: els.prodAudience.value.trim(),
        badge: els.prodBadge.value.trim(),
        image_url: els.prodImageUrl.value.trim() || '/assets/logo.jpg',
        description: els.prodDescription.value.trim(),
        active: els.prodActive.checked,
        featured: els.prodFeatured.checked,
      };

      els.prodSaveBtn.disabled = true;
      try {
        if (state.editingProductId) {
          await api(`/api/products/${state.editingProductId}`, {
            method: 'PUT',
            body: JSON.stringify(payload),
          });
          showToast('Producto actualizado con éxito.');
        } else {
          await api('/api/products', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
          showToast('Producto agregado a la tienda.');
        }
        resetProductForm();
        await refreshData();
      } catch (err) {
        showToast(err.message, true);
      } finally {
        els.prodSaveBtn.disabled = false;
      }
    });

    els.prodCancelEditBtn.addEventListener('click', resetProductForm);

    els.categoryForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {
        name: els.catName.value.trim(),
        section_group: els.catGroup.value,
        description: els.catDesc.value.trim(),
      };

      els.catSaveBtn.disabled = true;
      try {
        if (state.editingCategoryId) {
          await api(`/api/categories/${state.editingCategoryId}`, {
            method: 'PUT',
            body: JSON.stringify(payload),
          });
          showToast('Categoría actualizada.');
        } else {
          await api('/api/categories', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
          showToast('Nueva categoría creada.');
        }
        resetCategoryForm();
        await refreshData();
      } catch (err) {
        showToast(err.message, true);
      } finally {
        els.catSaveBtn.disabled = false;
      }
    });

    els.catCancelEditBtn.addEventListener('click', resetCategoryForm);

    els.newAdminForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const pass = els.newAdminPassword.value;
      const confirmPass = els.newAdminPasswordConfirm.value;
      if (pass !== confirmPass) {
        showToast('Las contraseñas no coinciden.', true);
        return;
      }

      els.newAdminSaveBtn.disabled = true;
      try {
        await api('/api/admins', {
          method: 'POST',
          body: JSON.stringify({
            display_name: els.newAdminDisplay.value.trim(),
            username: els.newAdminUsername.value.trim(),
            password: pass,
          }),
        });
        els.newAdminForm.reset();
        showToast('Nuevo administrador creado correctamente.');
        await refreshData();
      } catch (err) {
        showToast(err.message, true);
      } finally {
        els.newAdminSaveBtn.disabled = false;
      }
    });

    els.adminSearchInput.addEventListener('input', (e) => {
      state.searchQuery = e.target.value;
      renderProductList();
    });

    els.adminCategoryFilter.addEventListener('change', (e) => {
      state.categoryFilter = e.target.value;
      renderProductList();
    });
  }

  async function init() {
    bindEvents();
    try {
      const data = await api('/api/auth/me');
      showDashboard(data.admin, data.storage);
      await refreshData();
    } catch {
      showLogin();
    }
  }

  init();
})();
