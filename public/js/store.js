(function () {
  const state = {
    categories: [],
    products: [],
    selectedGroup: 'all',
    selectedCategory: 'todas',
    searchQuery: '',
  };

  const els = {
    categoryPills: document.getElementById('categoryPills'),
    productGrid: document.getElementById('productGrid'),
    resultsCount: document.getElementById('resultsCount'),
    activeAdvisorHint: document.getElementById('activeAdvisorHint'),
    searchInput: document.getElementById('searchInput'),
    groupTabs: document.querySelectorAll('.tab-btn'),
    jumpButtons: document.querySelectorAll('[data-jump-group]'),
    modal: document.getElementById('productModal'),
    modalClose: document.getElementById('modalClose'),
    modalSecondaryClose: document.getElementById('modalSecondaryClose'),
    modalImage: document.getElementById('modalImage'),
    modalTags: document.getElementById('modalTags'),
    modalTitle: document.getElementById('modalTitle'),
    modalPrice: document.getElementById('modalPrice'),
    modalDesc: document.getElementById('modalDesc'),
    modalAdvisorBox: document.getElementById('modalAdvisorBox'),
    modalWhatsappBtn: document.getElementById('modalWhatsappBtn'),
  };

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatPrice(value) {
    const num = Number(value) || 0;
    return '$' + num.toLocaleString('es-CO');
  }

  function formatPhoneDisplay(raw) {
    const digits = String(raw || '').replace(/\D/g, '');
    if (digits.length === 10) {
      return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`;
    }
    return raw;
  }

  function buildWhatsAppUrl(product) {
    const phone = String(product.whatsapp_number || (product.section_group === 'salud' ? '3133446721' : '3136126191')).replace(
      /\D/g,
      ''
    );
    const fullPhone = phone.startsWith('57') ? phone : `57${phone}`;
    const message = [
      `¡Hola Vitalook! Me interesa recibir información sobre este producto:`,
      `• Producto: ${product.name}`,
      `• Categoría: ${product.category_name}`,
      `• Precio: ${formatPrice(product.price)}`,
      `¿Me puedes confirmar disponibilidad y detalles?`,
    ].join('\n');

    return `https://wa.me/${fullPhone}?text=${encodeURIComponent(message)}`;
  }

  function getFilteredCategories() {
    if (state.selectedGroup === 'all') return state.categories;
    return state.categories.filter((c) => c.section_group === state.selectedGroup);
  }

  function getFilteredProducts() {
    const q = state.searchQuery.trim().toLowerCase();
    return state.products.filter((p) => {
      if (state.selectedGroup !== 'all' && p.section_group !== state.selectedGroup) {
        return false;
      }
      if (state.selectedCategory !== 'todas' && p.category_slug !== state.selectedCategory) {
        return false;
      }
      if (q) {
        const haystack = `${p.name} ${p.description} ${p.category_name} ${p.audience} ${p.badge}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }

  function renderCategoryPills() {
    const visibleCategories = getFilteredCategories();
    const pills = [
      `<button type="button" class="pill-btn ${state.selectedCategory === 'todas' ? 'active' : ''}" data-category="todas">Todas</button>`,
      ...visibleCategories.map(
        (cat) => `
          <button
            type="button"
            class="pill-btn ${state.selectedCategory === cat.slug ? 'active' : ''}"
            data-category="${escapeHtml(cat.slug)}"
          >
            ${escapeHtml(cat.name)}
          </button>
        `
      ),
    ];
    els.categoryPills.innerHTML = pills.join('');

    els.categoryPills.querySelectorAll('.pill-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedCategory = btn.dataset.category;
        renderCategoryPills();
        renderProducts();
      });
    });
  }

  function updateAdvisorHint() {
    if (state.selectedGroup === 'salud') {
      els.activeAdvisorHint.textContent = 'Sección Salud & Vitaminas · WhatsApp 313 344 6721';
    } else if (state.selectedGroup === 'moda') {
      els.activeAdvisorHint.textContent = 'Sección Ropa, Belleza & Accesorios · WhatsApp 313 612 6191';
    } else {
      els.activeAdvisorHint.textContent = 'Vitaminas: 313 344 6721 · Moda & Accesorios: 313 612 6191';
    }
  }

  function renderProducts() {
    const items = getFilteredProducts();
    updateAdvisorHint();

    els.resultsCount.textContent =
      items.length === 1 ? '1 producto disponible' : `${items.length} productos disponibles`;

    if (items.length === 0) {
      els.productGrid.innerHTML = `
        <div class="empty-state">
          <h3>No encontramos productos con ese filtro</h3>
          <p>Prueba otra palabra clave o explora todas las categorías de Vitalook.</p>
        </div>
      `;
      return;
    }

    els.productGrid.innerHTML = items
      .map((product) => {
        const waUrl = buildWhatsAppUrl(product);
        const imgSrc = product.image_url || '/assets/logo.jpg';
        return `
          <article class="product-card" data-product-id="${product.id}" tabindex="0" role="button" aria-label="Ver detalles de ${escapeHtml(product.name)}">
            <div class="product-media">
              <img src="${escapeHtml(imgSrc)}" alt="${escapeHtml(product.name)}" loading="lazy" onerror="this.src='/assets/logo.jpg'" />
              ${product.badge ? `<span class="product-badge">${escapeHtml(product.badge)}</span>` : ''}
              ${product.audience ? `<span class="product-audience">${escapeHtml(product.audience)}</span>` : ''}
            </div>
            <div class="product-body">
              <span class="product-cat">${escapeHtml(product.category_name)}</span>
              <h3 class="product-title">${escapeHtml(product.name)}</h3>
              <p class="product-desc">${escapeHtml(product.description || 'Producto seleccionado por Vitalook para tu bienestar y estilo.')}</p>
              <div class="product-footer">
                <span class="product-price">${formatPrice(product.price)}</span>
                <a
                  href="${waUrl}"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="card-wa-btn"
                  data-wa-direct="true"
                  title="Pedir información por WhatsApp"
                >
                  💬 Pedir info
                </a>
              </div>
            </div>
          </article>
        `;
      })
      .join('');

    els.productGrid.querySelectorAll('.product-card').forEach((card) => {
      const open = () => {
        const id = Number(card.dataset.productId);
        const product = state.products.find((p) => p.id === id);
        if (product) openModal(product);
      };

      card.addEventListener('click', (e) => {
        if (e.target.closest('[data-wa-direct="true"]')) return;
        open();
      });

      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          open();
        }
      });
    });
  }

  function openModal(product) {
    const waUrl = buildWhatsAppUrl(product);
    const phone = formatPhoneDisplay(
      product.whatsapp_number || (product.section_group === 'salud' ? '3133446721' : '3136126191')
    );
    const sectionLabel =
      product.section_group === 'salud'
        ? 'Asesoría en Vitaminas y Suplementos'
        : 'Asesoría en Ropa, Belleza y Accesorios';

    els.modalImage.src = product.image_url || '/assets/logo.jpg';
    els.modalImage.alt = product.name;
    els.modalImage.onerror = () => {
      els.modalImage.src = '/assets/logo.jpg';
    };

    const tags = [product.category_name];
    if (product.audience) tags.push(product.audience);
    if (product.badge) tags.push(product.badge);

    els.modalTags.innerHTML = tags
      .map((tag) => `<span class="modal-tag">${escapeHtml(tag)}</span>`)
      .join('');

    els.modalTitle.textContent = product.name;
    els.modalPrice.textContent = formatPrice(product.price);
    els.modalDesc.textContent =
      product.description || 'Consulta disponibilidad, tallas o presentación directamente con nuestro equipo.';

    els.modalAdvisorBox.innerHTML = `
      <strong>${escapeHtml(sectionLabel)}</strong>
      <span>Al hacer clic serás dirigido al WhatsApp oficial <b>${escapeHtml(phone)}</b> con el mensaje listo de este producto.</span>
    `;

    els.modalWhatsappBtn.href = waUrl;
    els.modalWhatsappBtn.textContent = `💬 Pedir información por WhatsApp (${phone})`;

    els.modal.classList.add('open');
    els.modal.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
  }

  function closeModal() {
    els.modal.classList.remove('open');
    els.modal.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
  }

  function setGroup(group) {
    state.selectedGroup = group;
    state.selectedCategory = 'todas';

    els.groupTabs.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.group === group);
    });

    renderCategoryPills();
    renderProducts();
  }

  function bindEvents() {
    els.groupTabs.forEach((btn) => {
      btn.addEventListener('click', () => setGroup(btn.dataset.group));
    });

    els.jumpButtons.forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const group = btn.dataset.jumpGroup;
        if (group) {
          e.preventDefault();
          setGroup(group);
          document.getElementById('catalogo').scrollIntoView({ behavior: 'smooth' });
        }
      });
    });

    els.searchInput.addEventListener('input', (e) => {
      state.searchQuery = e.target.value;
      renderProducts();
    });

    els.modalClose.addEventListener('click', closeModal);
    els.modalSecondaryClose.addEventListener('click', closeModal);
    els.modal.addEventListener('click', (e) => {
      if (e.target === els.modal) closeModal();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && els.modal.classList.contains('open')) {
        closeModal();
      }
    });
  }

  async function init() {
    bindEvents();
    try {
      const [catRes, prodRes] = await Promise.all([
        fetch('/api/categories'),
        fetch('/api/products'),
      ]);
      const catData = await catRes.json();
      const prodData = await prodRes.json();

      state.categories = catData.categories || [];
      state.products = prodData.products || [];

      renderCategoryPills();
      renderProducts();
    } catch (err) {
      els.resultsCount.textContent = 'Error al cargar el catálogo';
      els.productGrid.innerHTML = `
        <div class="empty-state">
          <h3>No pudimos cargar los productos</h3>
          <p>Verifica que el servidor de Vitalook esté encendido e intenta recargar la página.</p>
        </div>
      `;
    }
  }

  init();
})();
