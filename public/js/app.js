// KI Beauty & Personal Care — Shared Frontend Engine
// Handles: Light/Dark Theme, Header/Footer injection, Cart Drawer, Auth State, Toasts & Scroll Reveal

(function () {
  const CART_KEY = 'ki_beauty_cart_v1';
  const THEME_KEY = 'ki_beauty_theme';

  // Apply saved theme immediately (default: light)
  function applyTheme(theme) {
    const isDark = theme === 'dark';
    document.documentElement.classList.toggle('dark', isDark);
    try {
      localStorage.setItem(THEME_KEY, isDark ? 'dark' : 'light');
    } catch {}
    document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
      btn.setAttribute('aria-label', isDark ? 'Switch to light mode' : 'Switch to dark mode');
      btn.setAttribute('title', isDark ? 'Light mode' : 'Dark mode');
      const sun = btn.querySelector('.icon-sun');
      const moon = btn.querySelector('.icon-moon');
      if (sun && moon) {
        sun.classList.toggle('hidden', !isDark);
        moon.classList.toggle('hidden', isDark);
      }
    });
  }

  function formatINR(value) {
    const num = Number(value) || 0;
    return '₹' + num.toLocaleString('en-IN', { maximumFractionDigits: 0 });
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // Toast notifications
  function showToast(message, type = 'success') {
    let wrap = document.getElementById('ki-toast-wrap');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.id = 'ki-toast-wrap';
      wrap.className = 'fixed bottom-5 right-5 z-[100] flex flex-col gap-2 max-w-sm w-[calc(100vw-2.5rem)] pointer-events-none';
      document.body.appendChild(wrap);
    }
    const toast = document.createElement('div');
    const styles =
      type === 'error'
        ? 'bg-red-950 text-red-50 border-red-700/60'
        : type === 'info'
        ? 'bg-stone-900 text-amber-50 border-amber-500/40'
        : 'bg-stone-900 text-[#fbf8f3] border-[#b5894f]/60 dark:bg-[#241f1b]';
    toast.className = `toast-item pointer-events-auto flex items-center gap-3 rounded-2xl border px-4 py-3 text-sm shadow-2xl ${styles}`;
    const icon =
      type === 'error'
        ? '<svg class="w-4 h-4 text-red-300 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M12 9v4m0 4h.01M12 3l9 16H3L12 3z"/></svg>'
        : '<svg class="w-4 h-4 text-[#d7b27b] shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/></svg>';
    toast.innerHTML = `${icon}<span class="leading-snug">${escapeHtml(message)}</span>`;
    wrap.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(8px)';
      toast.style.transition = 'all 0.25s ease';
      setTimeout(() => toast.remove(), 260);
    }, 3200);
  }

  // Cart storage
  function getCart() {
    try {
      const raw = JSON.parse(localStorage.getItem(CART_KEY) || '[]');
      return Array.isArray(raw) ? raw : [];
    } catch {
      return [];
    }
  }

  function saveCart(items) {
    try {
      localStorage.setItem(CART_KEY, JSON.stringify(items));
    } catch {}
    updateCartBadges();
    renderCartDrawer();
  }

  function addToCart(product, qty = 1) {
    const items = getCart();
    const id = Number(product.id);
    const existing = items.find((i) => Number(i.id) === id);
    if (existing) {
      existing.quantity = Math.min(25, existing.quantity + qty);
    } else {
      items.push({
        id,
        slug: product.slug,
        name: product.name,
        price: Number(product.price),
        volume: product.volume || '',
        image_url: product.image_url || '/images/prod-serum.jpg',
        quantity: Math.max(1, Math.min(25, Number(qty) || 1)),
      });
    }
    saveCart(items);
    showToast(`Added "${product.name}" to your bag`);
    openCartDrawer();
  }

  function updateCartQty(id, delta) {
    let items = getCart();
    const target = items.find((i) => Number(i.id) === Number(id));
    if (!target) return;
    target.quantity += delta;
    if (target.quantity <= 0) {
      items = items.filter((i) => Number(i.id) !== Number(id));
    }
    saveCart(items);
  }

  function removeFromCart(id) {
    saveCart(getCart().filter((i) => Number(i.id) !== Number(id)));
  }

  function clearCart() {
    saveCart([]);
  }

  function getCartTotals() {
    const items = getCart();
    const count = items.reduce((s, i) => s + Number(i.quantity || 0), 0);
    const subtotal = items.reduce((s, i) => s + Number(i.price || 0) * Number(i.quantity || 0), 0);
    const shipping = subtotal === 0 || subtotal >= 999 ? 0 : 99;
    return { items, count, subtotal, shipping, total: subtotal + shipping };
  }

  function updateCartBadges() {
    const { count } = getCartTotals();
    document.querySelectorAll('[data-cart-count]').forEach((el) => {
      el.textContent = String(count);
      el.classList.toggle('hidden', count === 0);
    });
  }

  function logoSvg(classes = 'h-10 w-auto') {
    return `<svg class="${classes}" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 210 56" role="img" aria-label="KI Beauty & Care">
      <defs>
        <linearGradient id="kiHdrGold" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#D7B27B"/>
          <stop offset="55%" stop-color="#B5894F"/>
          <stop offset="100%" stop-color="#8C6434"/>
        </linearGradient>
      </defs>
      <g transform="translate(2, 4)">
        <rect x="0" y="0" width="48" height="48" rx="13" fill="none" stroke="url(#kiHdrGold)" stroke-width="1.8"/>
        <path d="M12.5 13.5 H16 V22.8 L25.2 13.5 H29.7 L20.2 22.9 L30.1 34.5 H25.5 L17.6 25.1 L16 26.6 V34.5 H12.5 V13.5 Z" fill="currentColor"/>
        <rect x="31.8" y="18" width="3.3" height="16.5" rx="0.9" fill="url(#kiHdrGold)"/>
        <circle cx="33.45" cy="14" r="2.2" fill="url(#kiHdrGold)"/>
      </g>
      <text x="63" y="29" font-family="Cormorant Garamond, Georgia, serif" font-size="25" font-weight="600" letter-spacing="4" fill="currentColor">KI</text>
      <text x="63" y="42" font-family="Plus Jakarta Sans, system-ui, sans-serif" font-size="7.8" font-weight="600" letter-spacing="2.2" fill="url(#kiHdrGold)">BEAUTY &amp; CARE</text>
    </svg>`;
  }

  // Auth cache
  let currentUser = null;
  async function fetchCurrentUser() {
    try {
      const res = await fetch('/api/auth/me', { credentials: 'same-origin' });
      const data = await res.json();
      currentUser = data.user || null;
    } catch {
      currentUser = null;
    }
    updateAuthLinks();
    return currentUser;
  }

  function updateAuthLinks() {
    document.querySelectorAll('[data-auth-slot]').forEach((slot) => {
      if (currentUser) {
        const isAdmin = currentUser.role === 'admin';
        slot.innerHTML = isAdmin
          ? `<a href="/admin" class="inline-flex items-center gap-1.5 rounded-full border border-[#b5894f]/40 bg-[#b5894f]/10 px-3.5 py-1.5 text-xs font-semibold tracking-wide text-[#8c6434] dark:text-[#e5c48c] hover:bg-[#b5894f]/20 transition">
              <span class="h-1.5 w-1.5 rounded-full bg-[#b5894f]"></span>Admin
            </a>`
          : `<a href="/account" class="inline-flex items-center gap-1.5 rounded-full border border-stone-900/15 dark:border-white/15 px-3.5 py-1.5 text-xs font-medium hover:border-[#b5894f] transition">
              <span>${escapeHtml(currentUser.name.split(' ')[0])}</span>
            </a>`;
      } else {
        slot.innerHTML = `<a href="/account" class="inline-flex items-center gap-1.5 rounded-full border border-stone-900/15 dark:border-white/15 px-3.5 py-1.5 text-xs font-medium hover:border-[#b5894f] transition">Sign In</a>`;
      }
    });
    document.querySelectorAll('[data-admin-nav]').forEach((el) => {
      el.classList.toggle('hidden', !currentUser || currentUser.role !== 'admin');
    });
  }

  function mountShell() {
    const path = window.location.pathname;
    const navClass = (href) => {
      const active =
        href === '/' ? path === '/' : path === href || path.startsWith(href + '/');
      return active
        ? 'text-[#8c6434] dark:text-[#e5c48c] font-semibold'
        : 'text-stone-700 dark:text-stone-300 hover:text-[#8c6434] dark:hover:text-[#e5c48c]';
    };

    const headerMount = document.getElementById('ki-header');
    if (headerMount) {
      headerMount.innerHTML = `
      <div class="bg-[#1c1917] dark:bg-[#231e19] text-[#f5ede2] text-[11px] sm:text-xs tracking-[0.12em] uppercase py-2 px-4 text-center">
        Complimentary Shipping on orders ₹999+ &nbsp;·&nbsp; pH-Balanced &amp; Dermatologist Tested
      </div>
      <header class="ki-glass sticky top-0 z-50 transition-colors duration-300">
        <div class="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 h-16 sm:h-20 flex items-center justify-between gap-4">
          <div class="flex items-center gap-3">
            <button id="ki-mobile-menu-btn" type="button" aria-label="Open menu"
              class="md:hidden inline-flex items-center justify-center w-10 h-10 rounded-full border border-stone-900/12 dark:border-white/15 hover:border-[#b5894f] transition">
              <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8">
                <path stroke-linecap="round" stroke-linejoin="round" d="M4 7h16M4 12h16M4 17h12"/>
              </svg>
            </button>
            <a href="/" class="flex items-center text-stone-900 dark:text-[#fbf8f3] shrink-0" aria-label="KI Beauty Home">
              ${logoSvg('h-9 sm:h-11 w-auto')}
            </a>
          </div>

          <nav class="hidden md:flex items-center gap-7 text-sm tracking-wide">
            <a href="/" class="${navClass('/')} transition">Home</a>
            <a href="/shop" class="${navClass('/shop')} transition">Shop</a>
            <a href="/blog" class="${navClass('/blog')} transition">Lab Journal</a>
            <a href="/account" class="${navClass('/account')} transition">Account</a>
            <a href="/admin" data-admin-nav class="hidden ${navClass('/admin')} transition">Admin</a>
          </nav>

          <div class="flex items-center gap-2 sm:gap-3">
            <button type="button" data-theme-toggle aria-label="Toggle dark mode"
              class="inline-flex items-center justify-center w-9 h-9 sm:w-10 sm:h-10 rounded-full border border-stone-900/12 dark:border-white/15 text-stone-700 dark:text-[#e5c48c] hover:border-[#b5894f] hover:bg-[#b5894f]/10 transition cursor-pointer">
              <svg class="icon-moon w-[18px] h-[18px]" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.75">
                <path stroke-linecap="round" stroke-linejoin="round" d="M21 12.79A9 9 0 1111.21 3 7 7 0 0021 12.79z"/>
              </svg>
              <svg class="icon-sun hidden w-[18px] h-[18px]" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.75">
                <circle cx="12" cy="12" r="4"/>
                <path stroke-linecap="round" stroke-linejoin="round" d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32l1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32l1.41-1.41"/>
              </svg>
            </button>

            <div data-auth-slot class="hidden sm:flex items-center"></div>

            <button type="button" id="ki-open-cart-btn" aria-label="Open shopping bag"
              class="relative inline-flex items-center gap-2 rounded-full bg-stone-900 dark:bg-[#d7b27b] text-[#fbf8f3] dark:text-[#141210] px-3.5 sm:px-4 h-9 sm:h-10 text-xs font-semibold tracking-wide hover:bg-[#8c6434] dark:hover:bg-[#ecd0a4] transition cursor-pointer">
              <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.9">
                <path stroke-linecap="round" stroke-linejoin="round" d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z"/>
              </svg>
              <span class="hidden sm:inline">Bag</span>
              <span data-cart-count class="hidden inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-[#d7b27b] dark:bg-stone-900 text-stone-900 dark:text-[#fbf8f3] text-[10px] font-bold">0</span>
            </button>
          </div>
        </div>
      </header>

      <!-- Mobile Navigation Drawer -->
      <div id="ki-mobile-backdrop" class="fixed inset-0 z-[70] bg-black/45 backdrop-blur-xs hidden opacity-0 transition-opacity duration-300"></div>
      <aside id="ki-mobile-drawer" class="fixed top-0 left-0 bottom-0 z-[80] w-72 max-w-[82vw] bg-[#fbf8f3] dark:bg-[#161311] border-r border-[#b5894f]/20 p-6 flex flex-col -translate-x-full transition-transform duration-300">
        <div class="flex items-center justify-between pb-6 border-b border-stone-900/10 dark:border-white/10">
          ${logoSvg('h-9 w-auto')}
          <button id="ki-close-mobile-btn" type="button" aria-label="Close menu" class="w-9 h-9 rounded-full border border-stone-900/15 dark:border-white/15 flex items-center justify-center">✕</button>
        </div>
        <nav class="flex flex-col gap-2 py-6 text-base font-medium">
          <a href="/" class="px-3 py-2.5 rounded-xl hover:bg-[#b5894f]/10 ${navClass('/')}">Home</a>
          <a href="/shop" class="px-3 py-2.5 rounded-xl hover:bg-[#b5894f]/10 ${navClass('/shop')}">Shop All</a>
          <a href="/blog" class="px-3 py-2.5 rounded-xl hover:bg-[#b5894f]/10 ${navClass('/blog')}">Lab Journal (Blogs)</a>
          <a href="/account" class="px-3 py-2.5 rounded-xl hover:bg-[#b5894f]/10 ${navClass('/account')}">My Account</a>
          <a href="/checkout" class="px-3 py-2.5 rounded-xl hover:bg-[#b5894f]/10 ${navClass('/checkout')}">Checkout</a>
          <a href="/admin" data-admin-nav class="hidden px-3 py-2.5 rounded-xl hover:bg-[#b5894f]/10 ${navClass('/admin')}">Admin Dashboard</a>
        </nav>
        <div class="mt-auto pt-4 border-t border-stone-900/10 dark:border-white/10 text-xs text-stone-500 dark:text-stone-400">
          Clean, barrier-first formulations crafted in small batches.
        </div>
      </aside>

      <!-- Cart Slide-Over Drawer -->
      <div id="ki-cart-backdrop" class="fixed inset-0 z-[70] bg-black/45 backdrop-blur-xs hidden opacity-0 transition-opacity duration-300"></div>
      <aside id="ki-cart-drawer" class="drawer-panel fixed top-0 right-0 bottom-0 z-[80] w-full max-w-md bg-[#fbf8f3] dark:bg-[#161311] border-l border-[#b5894f]/20 flex flex-col shadow-2xl">
        <div class="flex items-center justify-between px-6 py-5 border-b border-stone-900/10 dark:border-white/10">
          <div>
            <h2 class="text-2xl font-semibold">Your Ritual Bag</h2>
            <p class="text-xs text-stone-500 dark:text-stone-400 mt-0.5">Free shipping on orders above ₹999</p>
          </div>
          <button id="ki-close-cart-btn" type="button" aria-label="Close bag"
            class="w-9 h-9 rounded-full border border-stone-900/15 dark:border-white/15 hover:border-[#b5894f] flex items-center justify-center transition cursor-pointer">✕</button>
        </div>
        <div id="ki-cart-items" class="flex-1 overflow-y-auto px-6 py-4 space-y-4"></div>
        <div id="ki-cart-footer" class="px-6 py-5 border-t border-stone-900/10 dark:border-white/10 bg-white/70 dark:bg-[#1d1916]"></div>
      </aside>`;
    }

    const footerMount = document.getElementById('ki-footer');
    if (footerMount) {
      footerMount.innerHTML = `
      <footer class="mt-20 border-t border-[#b5894f]/20 bg-[#f4ede3] dark:bg-[#14110f] text-stone-800 dark:text-stone-200 transition-colors">
        <div class="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-14 sm:py-16 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-10">
          <div class="space-y-4">
            <a href="/" class="inline-block text-stone-900 dark:text-[#fbf8f3]">${logoSvg('h-11 w-auto')}</a>
            <p class="text-sm leading-relaxed text-stone-600 dark:text-stone-400 max-w-xs">
              Modern beauty &amp; personal care powered by liposomal delivery, pH-balanced surfactant science, and cold-pressed botanicals.
            </p>
            <div class="flex items-center gap-2 text-[11px] uppercase tracking-[0.14em] text-[#8c6434] dark:text-[#d7b27b] font-semibold">
              <span>Dermatologist Tested</span> · <span>Cruelty Free</span>
            </div>
          </div>

          <div>
            <h3 class="text-xl font-semibold mb-4">Collections</h3>
            <ul class="space-y-2.5 text-sm text-stone-600 dark:text-stone-400">
              <li><a href="/shop?category=skincare" class="hover:text-[#8c6434] dark:hover:text-[#e5c48c] transition">Skincare</a></li>
              <li><a href="/shop?category=haircare" class="hover:text-[#8c6434] dark:hover:text-[#e5c48c] transition">Haircare</a></li>
              <li><a href="/shop?category=body-care" class="hover:text-[#8c6434] dark:hover:text-[#e5c48c] transition">Body Care</a></li>
              <li><a href="/shop?category=botanical-fragrance" class="hover:text-[#8c6434] dark:hover:text-[#e5c48c] transition">Botanical Fragrance</a></li>
            </ul>
          </div>

          <div>
            <h3 class="text-xl font-semibold mb-4">Explore</h3>
            <ul class="space-y-2.5 text-sm text-stone-600 dark:text-stone-400">
              <li><a href="/blog" class="hover:text-[#8c6434] dark:hover:text-[#e5c48c] transition">KI Lab Journal (Blogs)</a></li>
              <li><a href="/shop" class="hover:text-[#8c6434] dark:hover:text-[#e5c48c] transition">Shop All Formulas</a></li>
              <li><a href="/account" class="hover:text-[#8c6434] dark:hover:text-[#e5c48c] transition">My Account &amp; Orders</a></li>
              <li><a href="/sitemap.xml" class="hover:text-[#8c6434] dark:hover:text-[#e5c48c] transition">XML Sitemap</a></li>
            </ul>
          </div>

          <div>
            <h3 class="text-xl font-semibold mb-3">KI Lab Notes</h3>
            <p class="text-sm text-stone-600 dark:text-stone-400 mb-4">
              Formulation dispatches, ingredient deep dives, and early access to seasonal launches.
            </p>
            <form id="ki-newsletter-form" class="flex flex-col sm:flex-row gap-2">
              <input type="email" name="email" required placeholder="Your email address" class="ki-input !py-2.5 text-sm flex-1">
              <button type="submit" class="ki-btn-primary !py-2.5 !px-5 text-xs shrink-0">Join</button>
            </form>
          </div>
        </div>
        <div class="border-t border-stone-900/10 dark:border-white/10">
          <div class="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-5 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-stone-500 dark:text-stone-400">
            <p>© ${new Date().getFullYear()} KI Beauty &amp; Personal Care. All rights reserved.</p>
            <p>Formulated for barrier longevity · Express delivery across India</p>
          </div>
        </div>
      </footer>`;

      const newsForm = document.getElementById('ki-newsletter-form');
      if (newsForm) {
        newsForm.addEventListener('submit', async (e) => {
          e.preventDefault();
          const email = newsForm.email.value.trim();
          try {
            const res = await fetch('/api/newsletter', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ email }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Subscription failed');
            showToast(data.message);
            newsForm.reset();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
      }
    }

    // Bind theme toggles
    document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = document.documentElement.classList.contains('dark') ? 'light' : 'dark';
        applyTheme(next);
      });
    });

    // Re-sync icon state
    applyTheme(document.documentElement.classList.contains('dark') ? 'dark' : 'light');

    // Bind mobile menu
    const mobBtn = document.getElementById('ki-mobile-menu-btn');
    const mobClose = document.getElementById('ki-close-mobile-btn');
    const mobDrawer = document.getElementById('ki-mobile-drawer');
    const mobBackdrop = document.getElementById('ki-mobile-backdrop');
    const toggleMobile = (open) => {
      if (!mobDrawer || !mobBackdrop) return;
      if (open) {
        mobBackdrop.classList.remove('hidden');
        requestAnimationFrame(() => {
          mobBackdrop.classList.remove('opacity-0');
          mobDrawer.classList.remove('-translate-x-full');
        });
      } else {
        mobBackdrop.classList.add('opacity-0');
        mobDrawer.classList.add('-translate-x-full');
        setTimeout(() => mobBackdrop.classList.add('hidden'), 300);
      }
    };
    mobBtn?.addEventListener('click', () => toggleMobile(true));
    mobClose?.addEventListener('click', () => toggleMobile(false));
    mobBackdrop?.addEventListener('click', () => toggleMobile(false));

    // Bind cart drawer
    document.getElementById('ki-open-cart-btn')?.addEventListener('click', openCartDrawer);
    document.getElementById('ki-close-cart-btn')?.addEventListener('click', closeCartDrawer);
    document.getElementById('ki-cart-backdrop')?.addEventListener('click', closeCartDrawer);

    updateCartBadges();
    renderCartDrawer();
  }

  function openCartDrawer() {
    const drawer = document.getElementById('ki-cart-drawer');
    const backdrop = document.getElementById('ki-cart-backdrop');
    if (!drawer || !backdrop) return;
    backdrop.classList.remove('hidden');
    requestAnimationFrame(() => {
      backdrop.classList.remove('opacity-0');
      drawer.classList.add('is-open');
    });
  }

  function closeCartDrawer() {
    const drawer = document.getElementById('ki-cart-drawer');
    const backdrop = document.getElementById('ki-cart-backdrop');
    if (!drawer || !backdrop) return;
    backdrop.classList.add('opacity-0');
    drawer.classList.remove('is-open');
    setTimeout(() => backdrop.classList.add('hidden'), 300);
  }

  function renderCartDrawer() {
    const itemsEl = document.getElementById('ki-cart-items');
    const footerEl = document.getElementById('ki-cart-footer');
    if (!itemsEl || !footerEl) return;

    const { items, subtotal, shipping, total } = getCartTotals();
    if (!items.length) {
      itemsEl.innerHTML = `
        <div class="h-full flex flex-col items-center justify-center text-center py-16">
          <div class="w-16 h-16 rounded-full bg-[#b5894f]/10 flex items-center justify-center mb-4 text-[#b5894f]">
            <svg class="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.5">
              <path stroke-linecap="round" stroke-linejoin="round" d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z"/>
            </svg>
          </div>
          <h3 class="text-2xl font-semibold mb-1">Your bag is empty</h3>
          <p class="text-sm text-stone-500 dark:text-stone-400 mb-6">Explore pH-balanced skincare, haircare &amp; botanicals.</p>
          <a href="/shop" class="ki-btn-primary text-xs">Explore Shop</a>
        </div>`;
      footerEl.innerHTML = '';
      return;
    }

    const freeShipLeft = Math.max(0, 999 - subtotal);
    const pct = Math.min(100, Math.round((subtotal / 999) * 100));

    itemsEl.innerHTML = `
      <div class="rounded-2xl bg-[#f4ede3] dark:bg-[#231f1c] p-3.5 text-xs">
        <p class="font-medium mb-2">${
          freeShipLeft === 0
            ? '✨ You unlocked complimentary doorstep shipping!'
            : `Add ${formatINR(freeShipLeft)} more for free shipping`
        }</p>
        <div class="h-1.5 rounded-full bg-stone-900/10 dark:bg-white/10 overflow-hidden">
          <div class="h-full rounded-full bg-[#b5894f] transition-all duration-500" style="width:${pct}%"></div>
        </div>
      </div>
      ${items
        .map(
          (item) => `
        <div class="flex gap-3.5 p-3 rounded-2xl bg-white dark:bg-[#1e1a17] border border-stone-900/6 dark:border-white/6">
          <img src="${escapeHtml(item.image_url)}" alt="${escapeHtml(item.name)}"
            class="w-20 h-20 rounded-xl object-cover shrink-0 bg-[#f4ede3]">
          <div class="flex-1 min-w-0">
            <div class="flex items-start justify-between gap-2">
              <a href="/product/${encodeURIComponent(item.slug)}" class="text-sm font-semibold leading-snug hover:text-[#8c6434] truncate">${escapeHtml(item.name)}</a>
              <button type="button" data-cart-remove="${item.id}" class="text-stone-400 hover:text-red-500 text-xs cursor-pointer" aria-label="Remove">✕</button>
            </div>
            <p class="text-xs text-stone-500 dark:text-stone-400 mt-0.5">${escapeHtml(item.volume)}</p>
            <div class="flex items-center justify-between mt-3">
              <div class="inline-flex items-center rounded-full border border-stone-900/15 dark:border-white/15">
                <button type="button" data-cart-dec="${item.id}" class="w-7 h-7 text-sm hover:text-[#b5894f] cursor-pointer">−</button>
                <span class="w-6 text-center text-xs font-semibold">${item.quantity}</span>
                <button type="button" data-cart-inc="${item.id}" class="w-7 h-7 text-sm hover:text-[#b5894f] cursor-pointer">+</button>
              </div>
              <span class="text-sm font-semibold">${formatINR(item.price * item.quantity)}</span>
            </div>
          </div>
        </div>`
        )
        .join('')}`;

    itemsEl.querySelectorAll('[data-cart-inc]').forEach((b) =>
      b.addEventListener('click', () => updateCartQty(b.dataset.cartInc, 1))
    );
    itemsEl.querySelectorAll('[data-cart-dec]').forEach((b) =>
      b.addEventListener('click', () => updateCartQty(b.dataset.cartDec, -1))
    );
    itemsEl.querySelectorAll('[data-cart-remove]').forEach((b) =>
      b.addEventListener('click', () => removeFromCart(b.dataset.cartRemove))
    );

    footerEl.innerHTML = `
      <div class="space-y-2 text-sm mb-4">
        <div class="flex justify-between text-stone-600 dark:text-stone-400">
          <span>Subtotal</span><span>${formatINR(subtotal)}</span>
        </div>
        <div class="flex justify-between text-stone-600 dark:text-stone-400">
          <span>Shipping</span><span>${shipping === 0 ? 'Free' : formatINR(shipping)}</span>
        </div>
        <div class="flex justify-between text-base font-semibold pt-2 border-t border-stone-900/10 dark:border-white/10">
          <span>Total</span><span>${formatINR(total)}</span>
        </div>
      </div>
      <a href="/checkout" class="ki-btn-primary w-full text-center">Proceed to Checkout</a>`;
  }

  // Reusable Product Card HTML
  function renderProductCard(p, delayClass = '') {
    const discount =
      p.compare_price && Number(p.compare_price) > Number(p.price)
        ? Math.round(((p.compare_price - p.price) / p.compare_price) * 100)
        : 0;
    return `
      <article class="ki-card overflow-hidden flex flex-col group reveal ${delayClass}">
        <a href="/product/${encodeURIComponent(p.slug)}" class="relative block aspect-square overflow-hidden bg-[#f4ede3] dark:bg-[#211d1a]">
          <img src="${escapeHtml(p.image_url || '/images/prod-serum.jpg')}" alt="${escapeHtml(p.name)}"
            loading="lazy" class="w-full h-full object-cover transition-transform duration-700 ease-out group-hover:scale-105">
          ${
            p.badge
              ? `<span class="absolute top-3 left-3 rounded-full bg-white/92 dark:bg-[#191614]/90 backdrop-blur px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#8c6434] dark:text-[#e5c48c] border border-[#b5894f]/20">${escapeHtml(p.badge)}</span>`
              : ''
          }
          ${
            discount > 0
              ? `<span class="absolute top-3 right-3 rounded-full bg-[#1c1917] dark:bg-[#d7b27b] text-[#fbf8f3] dark:text-[#141210] px-2.5 py-1 text-[10px] font-bold">-${discount}%</span>`
              : ''
          }
        </a>
        <div class="p-4 sm:p-5 flex flex-col flex-1">
          <div class="flex items-center justify-between gap-2 text-[11px] uppercase tracking-[0.12em] text-[#9e8e7b] mb-1.5">
            <span>${escapeHtml(p.category_name || 'Botanical Care')}</span>
            <span class="text-amber-600 dark:text-[#e5c48c] font-semibold">★ ${Number(p.rating || 4.8).toFixed(1)}</span>
          </div>
          <a href="/product/${encodeURIComponent(p.slug)}" class="font-serif text-xl font-semibold leading-snug hover:text-[#8c6434] dark:hover:text-[#e5c48c] transition mb-1.5">
            ${escapeHtml(p.name)}
          </a>
          <p class="text-xs text-stone-600 dark:text-stone-400 line-clamp-2 mb-4 flex-1">
            ${escapeHtml(p.short_description || '')}
          </p>
          <div class="flex items-center justify-between gap-3 pt-3 border-t border-stone-900/6 dark:border-white/6">
            <div>
              <span class="text-base font-bold">${formatINR(p.price)}</span>
              ${
                p.compare_price && Number(p.compare_price) > Number(p.price)
                  ? `<span class="text-xs text-stone-400 line-through ml-1.5">${formatINR(p.compare_price)}</span>`
                  : ''
              }
            </div>
            <button type="button" data-quick-add='${escapeHtml(JSON.stringify({
              id: p.id,
              slug: p.slug,
              name: p.name,
              price: p.price,
              volume: p.volume,
              image_url: p.image_url,
            }))}'
              class="rounded-full bg-stone-900 dark:bg-[#d7b27b] text-[#fbf8f3] dark:text-[#141210] px-4 py-2 text-xs font-semibold tracking-wide hover:bg-[#8c6434] dark:hover:bg-[#ecd0a4] active:scale-95 transition cursor-pointer">
              + Add
            </button>
          </div>
        </div>
      </article>`;
  }

  function bindQuickAddButtons(root = document) {
    root.querySelectorAll('[data-quick-add]').forEach((btn) => {
      if (btn.dataset.bound === '1') return;
      btn.dataset.bound = '1';
      btn.addEventListener('click', () => {
        try {
          const product = JSON.parse(btn.dataset.quickAdd);
          addToCart(product, 1);
        } catch {}
      });
    });
  }

  // IntersectionObserver scroll reveal
  let revealObserver;
  function initReveals() {
    if (!revealObserver) {
      revealObserver = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              entry.target.classList.add('is-visible');
              revealObserver.unobserve(entry.target);
            }
          });
        },
        { threshold: 0.08, rootMargin: '0px 0px -30px 0px' }
      );
    }
    document.querySelectorAll('.reveal:not(.is-visible)').forEach((el) => {
      revealObserver.observe(el);
    });
  }

  // Early theme boot before DOMContentLoaded
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'dark') document.documentElement.classList.add('dark');
  } catch {}

  document.addEventListener('DOMContentLoaded', () => {
    mountShell();
    fetchCurrentUser();
    initReveals();
    bindQuickAddButtons();
  });

  window.KI = {
    formatINR,
    escapeHtml,
    showToast,
    getCart,
    addToCart,
    updateCartQty,
    removeFromCart,
    clearCart,
    getCartTotals,
    openCartDrawer,
    closeCartDrawer,
    renderProductCard,
    bindQuickAddButtons,
    initReveals,
    fetchCurrentUser,
    applyTheme,
    getUser: () => currentUser,
  };
})();
