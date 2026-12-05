/* =============================================================================
   site.js — shared code for every page of the portfolio.
   You normally never edit this file. Each page only keeps its own list of
   projects (VIDEOS / DESIGNS / PROJECTS ...) and calls the helpers below.

   What lives here (so a fix in one place fixes every page):
     - Projects dropdown + dim scrim in the nav
     - Scroll-to-top button
     - Image paths:  fast .webp copy first, original file as automatic backup
     - Pop-up YouTube player with custom controls (prev / next / volume ...)
     - Full-screen image viewer (arrows, keyboard, swipe on phones)
   ============================================================================= */
(function () {
    'use strict';

    // ---------------------------------------------------------------------------
    // Small helpers
    // ---------------------------------------------------------------------------
    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s == null ? '' : s)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

    // Body scroll lock that works even when two pop-ups overlap
    let lockCount = 0;
    function lockScroll() { if (lockCount++ === 0) document.body.style.overflow = 'hidden'; }
    function unlockScroll() { if (lockCount > 0 && --lockCount === 0) document.body.style.overflow = ''; }

    // Typing in a slider / text box should never also trigger page shortcuts
    function isTyping(e) {
        const t = e.target;
        return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
    }

    // ---------------------------------------------------------------------------
    // Images: optimized .webp (made by optimize-images.py) with the original as
    // a fallback, so a new image you forgot to optimize still shows up.
    // ---------------------------------------------------------------------------
    const ORIGINAL_FOLDERS = {
        '3d': './ASSETS/IMAGES/3D/',
        'designs': './ASSETS/IMAGES/DESIGNS/',
        'photo-video': './ASSETS/IMAGES/photo-video/',
        'beyond': './ASSETS/IMAGES/beyond/'
    };
    const toWebp = (file) => file.replace(/\.[a-z0-9]+$/i, '') + '.webp';
    const enc = (file) => file.split('/').map(encodeURIComponent).join('/');

    // Returns { src, fallbacks } for an image.  size: 'thumb' | 'full'
    function image(folder, file, size) {
        const full = './site/img/' + folder + '/' + enc(toWebp(file));
        const thumb = './site/img/' + folder + '/thumb/' + enc(toWebp(file));
        const original = (ORIGINAL_FOLDERS[folder] || './') + enc(file);
        return size === 'thumb'
            ? { src: thumb, fallbacks: [full, original] }
            : { src: full, fallbacks: [original] };
    }
    // <img> markup with fallbacks baked in
    function imgTag(folder, file, size, alt, extra) {
        const im = image(folder, file, size);
        return `<img src="${im.src}" data-fallback="${im.fallbacks.join('|')}" alt="${esc(alt || '')}" ` +
            `loading="lazy" decoding="async"${extra ? ' ' + extra : ''}>`;
    }
    // One listener for every image on the page: on error, try the next fallback
    document.addEventListener('error', (e) => {
        const img = e.target;
        if (!(img instanceof HTMLImageElement) || !img.dataset.fallback) return;
        const list = img.dataset.fallback.split('|').filter(Boolean);
        const next = list.shift();
        img.dataset.fallback = list.join('|');
        if (next) img.src = next; else img.removeAttribute('data-fallback');
    }, true);

    // ---------------------------------------------------------------------------
    // YouTube helpers
    // ---------------------------------------------------------------------------
    function youTubeId(url) {
        if (!url) return null;
        const patterns = [
            /youtu\.be\/([a-zA-Z0-9_-]{6,})/,
            /[?&]v=([a-zA-Z0-9_-]{6,})/,
            /youtube\.com\/(?:shorts|embed|live)\/([a-zA-Z0-9_-]{6,})/
        ];
        for (const p of patterns) {
            const m = String(url).match(p);
            if (m) return m[1];
        }
        return null;
    }
    const ytThumb = (id) => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

    // The YouTube API (~1 MB) is only downloaded when someone is about to watch
    let ytApiPromise = null;
    function loadYouTubeApi() {
        if (ytApiPromise) return ytApiPromise;
        ytApiPromise = new Promise((resolve) => {
            if (window.YT && window.YT.Player) return resolve();
            const prev = window.onYouTubeIframeAPIReady;
            window.onYouTubeIframeAPIReady = function () { if (prev) prev(); resolve(); };
            const tag = document.createElement('script');
            tag.src = 'https://www.youtube.com/iframe_api';
            tag.async = true;
            document.head.appendChild(tag);
        });
        return ytApiPromise;
    }
    // Warm up connections so the first click plays faster
    function preconnectYouTube() {
        ['https://www.youtube.com', 'https://i.ytimg.com', 'https://www.google.com'].forEach((href) => {
            if (document.querySelector(`link[rel="preconnect"][href="${href}"]`)) return;
            const l = document.createElement('link');
            l.rel = 'preconnect'; l.href = href; l.crossOrigin = '';
            document.head.appendChild(l);
        });
    }

    // ---------------------------------------------------------------------------
    // Pop-up video player (needs the reel-modal markup that's on each page)
    //   const player = Site.videoModal(['id1', 'id2', ...]);
    //   player.open('id1');
    // ---------------------------------------------------------------------------
    function videoModal(videoIds) {
        const overlay = $('reel-modal-overlay');
        if (!overlay) return { open() { }, close() { } };
        const box = overlay.querySelector('.reel-modal-box');
        const closeBtn = $('reel-modal-close');
        const fallback = $('reel-modal-fallback');
        const prevBtn = $('reel-modal-prev');
        const nextBtn = $('reel-modal-next');
        const playBtn = $('yt-playpause');
        const playIcon = $('yt-play-icon');
        const pauseIcon = $('yt-pause-icon');
        const progress = $('yt-progress');
        const progressFill = $('yt-progress-fill');
        const timeEl = $('yt-time');
        const muteBtn = $('yt-mute');
        const muteOnIcon = $('yt-mute-on-icon');
        const muteOffIcon = $('yt-mute-off-icon');
        const volume = $('yt-volume-slider');
        const fsBtn = $('yt-fullscreen');

        const ids = videoIds.filter(Boolean);
        let player = null;
        let playerReady = false;
        let isOpen = false;
        let index = 0;
        let currentId = null;
        let timer = null;
        let stopTimer = null;
        let lastVolume = 60;
        let lastFocus = null;

        const fmt = (sec) => {
            sec = Math.floor(sec || 0);
            const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
            return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0');
        };

        function setPlayingIcon(playing) {
            if (playIcon) playIcon.style.display = playing ? 'none' : 'block';
            if (pauseIcon) pauseIcon.style.display = playing ? 'block' : 'none';
        }
        function updateMuteIcon() {
            const muted = playerReady && player.isMuted();
            if (muteOnIcon) muteOnIcon.style.display = muted ? 'block' : 'none';
            if (muteOffIcon) muteOffIcon.style.display = muted ? 'none' : 'block';
        }
        function tick() {
            if (!playerReady) return;
            const cur = player.getCurrentTime() || 0;
            const dur = player.getDuration() || 0;
            if (progressFill) progressFill.style.width = (dur ? (cur / dur) * 100 : 0) + '%';
            if (timeEl) timeEl.textContent = fmt(cur) + ' / ' + fmt(dur);
            if (progress) progress.setAttribute('aria-valuenow', dur ? Math.round((cur / dur) * 100) : 0);
        }
        function startLoop() { clearInterval(timer); timer = setInterval(tick, 250); }
        function stopLoop() { clearInterval(timer); timer = null; }

        function resetUi() {
            if (progressFill) progressFill.style.width = '0%';
            if (timeEl) timeEl.textContent = '0:00 / 0:00';
            setPlayingIcon(false);
        }

        function load(id) {
            if (!player) {
                player = new YT.Player('yt-mount', {
                    videoId: id,
                    host: 'https://www.youtube-nocookie.com',
                    playerVars: {
                        autoplay: 1, controls: 0, modestbranding: 1, rel: 0,
                        iv_load_policy: 3, playsinline: 1, fs: 0, disablekb: 1
                    },
                    events: {
                        onReady: (e) => {
                            playerReady = true;
                            e.target.setVolume(lastVolume);
                            if (volume) volume.value = lastVolume;
                            // The visitor may have closed the pop-up while it was loading
                            if (isOpen) { e.target.playVideo(); startLoop(); }
                            else e.target.stopVideo();
                            if (currentId !== id && isOpen) e.target.loadVideoById(currentId);
                            updateMuteIcon();
                        },
                        onStateChange: (e) => {
                            const playing = e.data === YT.PlayerState.PLAYING;
                            setPlayingIcon(playing);
                            if (playing && !isOpen) e.target.pauseVideo(); // never play hidden
                            if (playing) startLoop();
                            if (e.data === YT.PlayerState.ENDED && ids.length > 1) next();
                        }
                    }
                });
            } else if (playerReady) {
                player.loadVideoById(id);
                player.setVolume(lastVolume);
                updateMuteIcon();
            }
        }

        function open(id) {
            if (!id) return;
            const i = ids.indexOf(id);
            index = i >= 0 ? i : 0;
            currentId = id;
            clearTimeout(stopTimer);
            if (fallback) fallback.href = 'https://www.youtube.com/watch?v=' + id;
            resetUi();
            if (!isOpen) {
                isOpen = true;
                lastFocus = document.activeElement;
                overlay.classList.add('active');
                overlay.setAttribute('aria-hidden', 'false');
                lockScroll();
                setTimeout(() => closeBtn && closeBtn.focus({ preventScroll: true }), 50);
            }
            loadYouTubeApi().then(() => { if (isOpen && currentId === id) load(id); });
        }

        function close() {
            if (!isOpen) return;
            isOpen = false;
            overlay.classList.remove('active');
            overlay.setAttribute('aria-hidden', 'true');
            unlockScroll();
            stopLoop();
            if (document.fullscreenElement) document.exitFullscreen().catch(() => { });
            if (playerReady) player.pauseVideo();
            // Fully stop after the fade-out (cancelled if it's reopened quickly)
            stopTimer = setTimeout(() => { if (playerReady && !isOpen) player.stopVideo(); }, 450);
            if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
        }

        function next() { if (ids.length) open(ids[(index + 1) % ids.length]); }
        function prev() { if (ids.length) open(ids[(index - 1 + ids.length) % ids.length]); }

        // Arrows only make sense with more than one video
        const multi = ids.length > 1;
        if (prevBtn) prevBtn.style.display = multi ? '' : 'none';
        if (nextBtn) nextBtn.style.display = multi ? '' : 'none';

        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.setAttribute('aria-hidden', 'true');
        overlay.setAttribute('aria-label', 'Video player');
        if (progress) {
            progress.setAttribute('role', 'slider');
            progress.setAttribute('aria-label', 'Seek');
            progress.setAttribute('aria-valuemin', '0');
            progress.setAttribute('aria-valuemax', '100');
            progress.tabIndex = 0;
        }

        closeBtn && closeBtn.addEventListener('click', close);
        prevBtn && prevBtn.addEventListener('click', prev);
        nextBtn && nextBtn.addEventListener('click', next);
        overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });

        playBtn && playBtn.addEventListener('click', () => {
            if (!playerReady) return;
            if (player.getPlayerState() === YT.PlayerState.PLAYING) player.pauseVideo();
            else player.playVideo();
        });
        const seekTo = (pct) => {
            if (!playerReady) return;
            const dur = player.getDuration();
            if (dur) { player.seekTo(dur * Math.min(1, Math.max(0, pct)), true); tick(); }
        };
        if (progress) {
            progress.addEventListener('click', (e) => {
                const r = progress.getBoundingClientRect();
                seekTo((e.clientX - r.left) / r.width);
            });
            progress.addEventListener('keydown', (e) => {
                if (!playerReady) return;
                const dur = player.getDuration() || 1;
                const cur = player.getCurrentTime() || 0;
                if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); seekTo((cur + 5) / dur); }
                if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); seekTo((cur - 5) / dur); }
            });
        }
        muteBtn && muteBtn.addEventListener('click', () => {
            if (!playerReady) return;
            if (player.isMuted()) {
                player.unMute(); player.setVolume(lastVolume || 60);
                if (volume) volume.value = lastVolume || 60;
            } else {
                player.mute(); if (volume) volume.value = 0;
            }
            updateMuteIcon();
        });
        volume && volume.addEventListener('input', () => {
            if (!playerReady) return;
            const v = Number(volume.value);
            player.setVolume(v);
            if (v === 0) player.mute();
            else { if (player.isMuted()) player.unMute(); lastVolume = v; }
            updateMuteIcon();
        });
        fsBtn && fsBtn.addEventListener('click', () => {
            const d = document;
            if (d.fullscreenElement || d.webkitFullscreenElement) {
                (d.exitFullscreen || d.webkitExitFullscreen).call(d);
                return;
            }
            const req = box.requestFullscreen || box.webkitRequestFullscreen;
            if (req) req.call(box);
            else { // iPhone Safari: no fullscreen for divs — use the native player instead
                const iframe = box.querySelector('iframe');
                const r = iframe && (iframe.webkitEnterFullscreen || iframe.requestFullscreen);
                if (r) r.call(iframe);
            }
        });

        document.addEventListener('keydown', (e) => {
            if (!isOpen) return;
            if (e.key === 'Escape') { close(); return; }
            if (isTyping(e)) return; // volume slider uses the arrow keys itself
            if (e.key === 'ArrowRight') next();
            if (e.key === 'ArrowLeft') prev();
            if (e.key === ' ' || e.key === 'k') {
                if (e.target === playBtn) return;
                e.preventDefault(); playBtn && playBtn.click();
            }
            if (e.key === 'm') muteBtn && muteBtn.click();
            if (e.key === 'f') fsBtn && fsBtn.click();
        });

        // Start downloading the player the moment someone heads for a video
        const warm = () => { preconnectYouTube(); loadYouTubeApi(); };
        document.addEventListener('pointerover', function onHover(e) {
            if (e.target.closest && e.target.closest('[data-video-id], .proj-card, .project-card')) {
                document.removeEventListener('pointerover', onHover);
                warm();
            }
        });

        return { open, close, next, prev };
    }

    // ---------------------------------------------------------------------------
    // Image viewer
    //   const viewer = Site.lightbox([ ['a.webp','b.webp'], ['c.webp'] ]);
    //   viewer.open(groupIndex, imageIndex)
    // Each group = one project; arrows go through its images, then on to the
    // next project. Fallbacks (originals) can be passed per image as {src, fallbacks}.
    // ---------------------------------------------------------------------------
    function lightbox(groups) {
        const overlay = $('lightbox-overlay');
        if (!overlay) return { open() { }, close() { } };
        const img = $('lightbox-img');
        const closeBtn = $('lightbox-close');
        const prevBtn = $('lightbox-prev');
        const nextBtn = $('lightbox-next');
        const counter = $('lightbox-counter');
        let g = 0, i = 0, isOpen = false, lastFocus = null;

        const norm = (it) => (typeof it === 'string' ? { src: it, fallbacks: [] } : it);
        const total = () => groups.reduce((n, grp) => n + grp.length, 0);

        function render() {
            const grp = groups[g] || [];
            const it = norm(grp[i]);
            if (!it) return;
            img.classList.add('is-loading');
            img.onload = () => img.classList.remove('is-loading');
            img.dataset.fallback = (it.fallbacks || []).join('|');
            img.src = it.src;
            if (it.alt != null) img.alt = it.alt;
            const canNav = total() > 1;
            if (prevBtn) prevBtn.style.display = canNav ? 'flex' : 'none';
            if (nextBtn) nextBtn.style.display = canNav ? 'flex' : 'none';
            if (counter) counter.textContent = grp.length > 1 ? (i + 1) + ' / ' + grp.length : '';
            // Preload the next picture so the arrow feels instant
            const n = peek(1);
            if (n) { const p = new Image(); p.decoding = 'async'; p.src = norm(n).src; }
        }
        function peek(dir) {
            let gg = g, ii = i + dir;
            if (ii >= (groups[gg] || []).length) { gg = (gg + 1) % groups.length; ii = 0; }
            if (ii < 0) { gg = (gg - 1 + groups.length) % groups.length; ii = groups[gg].length - 1; }
            return groups[gg] && groups[gg][ii];
        }
        function next() {
            if (i < groups[g].length - 1) i++;
            else { g = (g + 1) % groups.length; i = 0; }
            render();
        }
        function prev() {
            if (i > 0) i--;
            else { g = (g - 1 + groups.length) % groups.length; i = groups[g].length - 1; }
            render();
        }
        function open(groupIndex, imageIndex) {
            g = groupIndex || 0; i = imageIndex || 0;
            render();
            if (!isOpen) {
                isOpen = true;
                lastFocus = document.activeElement;
                overlay.classList.add('active');
                overlay.setAttribute('aria-hidden', 'false');
                lockScroll();
                setTimeout(() => closeBtn && closeBtn.focus({ preventScroll: true }), 50);
            }
        }
        function close() {
            if (!isOpen) return;
            isOpen = false;
            overlay.classList.remove('active');
            overlay.setAttribute('aria-hidden', 'true');
            unlockScroll();
            if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
        }

        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.setAttribute('aria-hidden', 'true');
        overlay.setAttribute('aria-label', 'Image viewer');

        closeBtn && closeBtn.addEventListener('click', close);
        nextBtn && nextBtn.addEventListener('click', next);
        prevBtn && prevBtn.addEventListener('click', prev);
        overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
        document.addEventListener('keydown', (e) => {
            if (!isOpen) return;
            if (e.key === 'Escape') close();
            if (total() < 2) return;
            if (e.key === 'ArrowRight') next();
            if (e.key === 'ArrowLeft') prev();
        });
        // Swipe left/right on phones
        let sx = 0, sy = 0;
        overlay.addEventListener('touchstart', (e) => {
            sx = e.touches[0].clientX; sy = e.touches[0].clientY;
        }, { passive: true });
        overlay.addEventListener('touchend', (e) => {
            const dx = e.changedTouches[0].clientX - sx;
            const dy = e.changedTouches[0].clientY - sy;
            if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && total() > 1) (dx < 0 ? next : prev)();
        }, { passive: true });

        return { open, close, next, prev, setGroups(gs) { groups = gs; } };
    }

    // ---------------------------------------------------------------------------
    // Project grid card (used by Video Edits / Designs / 3D / Photo pages)
    // ---------------------------------------------------------------------------
    const ICON_PLAY = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="5 3 19 12 5 21 5 3"/></svg>';
    const ICON_EXPAND = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>';

    function card({ thumbHtml, category, title, count, isVideo, onClick, videoId }) {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'proj-card';
        el.setAttribute('aria-label', (isVideo ? 'Play video: ' : 'View images: ') + title);
        if (videoId) el.dataset.videoId = videoId;
        el.innerHTML = `
            <div class="proj-thumb">
                ${thumbHtml}
                ${count > 1 ? `<span class="proj-count-badge">${count} images</span>` : ''}
                <span class="proj-play">${isVideo ? ICON_PLAY : ICON_EXPAND}</span>
            </div>
            <div class="proj-meta">
                <span class="proj-tag">${esc(category)}</span>
                <h3>${esc(title)}</h3>
            </div>`;
        el.addEventListener('click', onClick);
        return el;
    }
    function ytThumbTag(id, alt) {
        // hqdefault always exists; fall back to the YouTube default if not
        return `<img src="${ytThumb(id)}" data-fallback="https://i.ytimg.com/vi/${id}/0.jpg" alt="${esc(alt || '')}" loading="lazy" decoding="async">`;
    }

    // ---------------------------------------------------------------------------
    // Nav: Projects dropdown + scrim, scroll-to-top. Runs on every page.
    // ---------------------------------------------------------------------------
    function initNav() {
        const dd = $('nav-dropdown');
        const trigger = $('nav-dropdown-trigger');
        const scrim = $('nav-scrim');
        if (!dd || !trigger) return;
        const panel = dd.querySelector('.nav-dropdown-panel');
        const hoverCapable = window.matchMedia('(hover: hover)').matches;

        function setOpen(open) {
            dd.classList.toggle('open', open);
            trigger.setAttribute('aria-expanded', open ? 'true' : 'false');
            scrim && scrim.classList.toggle('active', open);
        }
        trigger.addEventListener('click', (e) => {
            e.stopPropagation();
            setOpen(!dd.classList.contains('open'));
        });
        if (hoverCapable) {
            dd.addEventListener('mouseenter', () => scrim && scrim.classList.add('active'));
            dd.addEventListener('mouseleave', () => {
                if (!dd.classList.contains('open') && scrim) scrim.classList.remove('active');
            });
        }
        scrim && scrim.addEventListener('click', () => setOpen(false));
        document.addEventListener('click', (e) => { if (!dd.contains(e.target)) setOpen(false); });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && dd.classList.contains('open')) { setOpen(false); trigger.focus(); }
        });
        // Keyboard: Tab out of the menu closes it
        dd.addEventListener('focusout', (e) => {
            if (!dd.contains(e.relatedTarget)) setOpen(false);
        });
        // Mark the page you're on
        if (panel) {
            const here = location.pathname.split('/').pop() || 'index.html';
            panel.querySelectorAll('a').forEach((a) => {
                if (a.getAttribute('href').replace('./', '') === here) a.setAttribute('aria-current', 'page');
            });
        }
    }

    function initScrollTop() {
        const btn = $('scroll-top-btn');
        if (!btn) return;
        let ticking = false;
        window.addEventListener('scroll', () => {
            if (ticking) return;
            ticking = true;
            requestAnimationFrame(() => {
                btn.classList.toggle('visible', window.scrollY > 500);
                ticking = false;
            });
        }, { passive: true });
        btn.addEventListener('click', () => {
            const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
        });
    }

    // Every external link opens safely in a new tab
    function hardenLinks() {
        document.querySelectorAll('a[target="_blank"]').forEach((a) => {
            const rel = (a.getAttribute('rel') || '').split(/\s+/);
            ['noopener', 'noreferrer'].forEach((r) => { if (!rel.includes(r)) rel.push(r); });
            a.setAttribute('rel', rel.join(' ').trim());
        });
    }

    function init() { initNav(); initScrollTop(); hardenLinks(); }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();

    window.Site = { $, esc, image, imgTag, youTubeId, ytThumb, ytThumbTag, videoModal, lightbox, card, hardenLinks, lockScroll, unlockScroll };
})();
