(function () {
    "use strict";

    function normalizeImageIdentity(path) {
        return String(path || "")
            .trim()
            .replace(/[?#].*$/, "")
            .replace(/^https?:\/\/[^/]+\/?/i, "")
            .replace(/^\/+/, "")
            .toLowerCase();
    }

    function revealDecodedImage(card, image, readyClass, unavailableClass) {
        if (!image?.naturalWidth) return;
        const reveal = () => {
            if (!image.naturalWidth) return;
            card.classList.remove(unavailableClass);
            card.classList.add(readyClass);
        };
        if (typeof image.decode !== "function") {
            reveal();
            return;
        }
        image.decode().then(reveal).catch(reveal);
    }

    // WebP from Wiki Sync remains a normal image, including animated WebP.
    // Native video URLs can also occur in local and legacy character data.
    const isTokenVideo = src => /\.(?:webm|mp4|m4v|ogv)$/i.test(String(src || "").split(/[?#]/)[0]);
    const tag = "cripta-token-video";
    let observer;
    function observeVideo(video) {
        const run = visible => {
            if (!visible || !video.isConnected) { video.pause(); return; }
            if (!video.hasAttribute("src")) video.src = video.dataset.tokenSrc;
            if (!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) void video.play().catch(() => {});
        };
        video.onvisibility = run;
        if (!window.IntersectionObserver) return run(true);
        observer ??= new IntersectionObserver(entries => {
            for (const entry of entries) entry.target.onvisibility?.(entry.isIntersecting);
        });
        observer.observe(video);
    }

    if (window.customElements && !customElements.get(tag)) {
        customElements.define(tag, class extends HTMLElement {
            connectedCallback() {
                queueMicrotask(() => {
                    const video = this.querySelector("video");
                    if (!this.isConnected || !video || video.onvisibility) return;
                    video.defaultMuted = video.muted = true;
                    const card = this.closest("[data-roster-card]");
                    video.onloadeddata = () => {
                        card?.classList.remove("npc-card--main-unavailable");
                        card?.classList.add("npc-card--main-ready");
                    };
                    video.onerror = () => {
                        if (!this.isConnected) return;
                        const backup = video.dataset.fallbackSrc;
                        if (card && backup && !isTokenVideo(backup)) {
                            const image = new Image();
                            image.alt = "";
                            image.className = video.className;
                            image.style.cssText = video.style.cssText;
                            image.src = backup;
                            this.replaceWith(image);
                            watchImage(card, image);
                            return;
                        }
                        card?.classList.add("npc-card--main-unavailable");
                        const fallback = document.createElement("i");
                        fallback.className = "fas fa-user managed-entry-icon";
                        fallback.setAttribute("aria-label", video.getAttribute("aria-label") || "Token");
                        this.replaceWith(fallback);
                    };
                    observeVideo(video);
                });
            }
            disconnectedCallback() {
                const video = this.querySelector("video");
                if (!video) return;
                observer?.unobserve(video);
                video.onvisibility = video.onerror = video.onloadeddata = null;
                video.pause();
                video.removeAttribute("src");
                video.load();
            }
        });
    }

    function tokenVideo(src, alt = "") {
        if (!isTokenVideo(src) || !window.customElements) return null;
        const host = document.createElement(tag);
        host.style.display = "contents";
        const video = document.createElement("video");
        video.dataset.tokenSrc = src;
        video.setAttribute("aria-label", alt || "Token");
        video.setAttribute("muted", "");
        video.loop = video.playsInline = true;
        video.preload = "auto";
        video.style.cssText = "object-fit:contain;pointer-events:none";
        host.append(video);
        return host;
    }

    function videoMarkup(src, alt, fill = false) {
        const host = tokenVideo(src, alt);
        if (host && fill) Object.assign(host.firstElementChild.style, {width:"100%", height:"100%"});
        return host?.outerHTML || "";
    }

    function watchImage(card, image) {
        if (!image) return;
        const useVideo = src => {
            const host = tokenVideo(src, image.alt);
            if (!host) return false;
            const video = host.firstElementChild;
            video.className = image.className;
            video.style.cssText = image.style.cssText;
            video.dataset.fallbackSrc = image.dataset.fallbackSrc || "";
            image.replaceWith(host);
            return true;
        };
        if (useVideo(image.getAttribute?.("src") || image.src)) return;
        const readyClass = "npc-card--main-ready";
        const unavailableClass = "npc-card--main-unavailable";

        const handleLoad = () => revealDecodedImage(card, image, readyClass, unavailableClass);
        const handleError = () => {
            card.classList.remove(readyClass);
            const originalSource = String(image.dataset.originalSrc || "").trim();
            const isDedicated = image.dataset.mediaDedicated === "true";
            if (isDedicated && originalSource && image.dataset.mediaRetry !== "true") {
                image.dataset.mediaRetry = "true";
                const retryUrl = new URL(originalSource, window.location.href);
                retryUrl.searchParams.set("_retry", "1");
                window.setTimeout(() => { image.src = retryUrl.href; }, 160);
                return;
            }

            const fallbackSource = String(image.dataset.fallbackSrc || "").trim();
            if (fallbackSource
                && image.dataset.mediaFallbackUsed !== "true"
                && normalizeImageIdentity(fallbackSource) !== normalizeImageIdentity(image.currentSrc || image.src)) {
                image.dataset.mediaFallbackUsed = "true";
                if (!useVideo(fallbackSource)) image.src = fallbackSource;
                return;
            }
            card.classList.add(unavailableClass);
        };

        image.addEventListener("load", handleLoad);
        image.addEventListener("error", handleError);
        if (image.complete) {
            if (image.naturalWidth) handleLoad();
            else handleError();
        }
    }

    function init(container) {
        container?.querySelectorAll("[data-roster-card]").forEach((card) => {
            if (card.dataset.mediaLoadingReady === "true") return;
            card.dataset.mediaLoadingReady = "true";
            watchImage(card, card.querySelector(".img-main"));
        });
    }

    function initPortraitTilt(container, signal, enabled = () => true) {
        const motion = window.matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)');
        const options = { passive: true, signal };
        let plate = null;
        let frame = 0;
        let x, y;

        function reset() {
            if (!plate) return;
            cancelAnimationFrame(frame);
            frame = 0;
            plate.classList.remove('is-tilting');
            plate.style.removeProperty('--portrait-tilt-x');
            plate.style.removeProperty('--portrait-tilt-y');
            plate = null;
        }

        function paint() {
            frame = 0;
            if (!plate.isConnected || !enabled()) return reset();
            // Use the stationary card for hit testing, even when a corner tilts away.
            const rect = plate.parentElement.getBoundingClientRect();
            const u = (x - rect.left - plate.offsetLeft) / plate.offsetWidth;
            const v = (y - rect.top - plate.offsetTop) / plate.offsetHeight;
            if (!(u >= 0 && u <= 1 && v >= 0 && v <= 1)) return reset();
            plate.style.setProperty('--portrait-tilt-x', (2 * u - 1).toFixed(3));
            plate.style.setProperty('--portrait-tilt-y', (2 * v - 1).toFixed(3));
            plate.classList.add('is-tilting');
        }

        container.addEventListener('pointermove', event => {
            if (event.pointerType !== 'mouse' || event.buttons || !motion.matches
                || !enabled()) return reset();
            const next = event.target.closest('.npc-card[data-roster-card="npc"], .player-art')
                ?.querySelector('.npc-atlas-plate, .player-illustration');
            if (next !== plate) reset();
            if (!next) return;
            plate = next;
            x = event.clientX;
            y = event.clientY;
            if (!frame) frame = requestAnimationFrame(paint);
        }, options);
        container.addEventListener('pointerout', event => {
            if (plate && !plate.parentElement?.contains(event.relatedTarget)) reset();
        }, options);
        container.addEventListener('pointerdown', reset, options);
        container.addEventListener('pointercancel', reset, options);
        window.addEventListener('scroll', reset, { ...options, capture: true });
        window.addEventListener('blur', reset, options);
        window.addEventListener('resize', reset, options);
        motion.addEventListener('change', reset, options);
        signal.addEventListener('abort', reset, { once: true });
    }

    // Compare crops at the gallery's aspect ratio. Give detail in
    // the upper part of the subject more weight than the ground or the frame.
    function landscapeFocus(pixels, stride, left, top, width, height, galleryRatio) {
        const crop = Math.round(height * galleryRatio);
        const travel = width - crop;
        const detail = new Float32Array(width);
        const margin = Math.ceil(width * .04);
        const luminance = i => (pixels[i] + 2 * pixels[i + 1] + pixels[i + 2]) / 4;
        const band = height * .45;
        for (let y = Math.ceil(height * .06); y < band; y++) {
            for (let x = margin; x < width - margin; x++) {
                const i = 4 * ((top + y) * stride + left + x);
                const dx = luminance(i + 4) - luminance(i - 4);
                const dy = luminance(i + 4 * stride) - luminance(i - 4 * stride);
                detail[x] += Math.min(Math.hypot(dx, dy), 128) * (1 - y / band);
            }
        }

        // Prefer detail near the middle of the arch, away from its curved edges.
        const score = start => {
            let total = 0;
            for (let i = 0; i < crop; i++) {
                total += detail[start + i] * (1 - Math.abs((2 * i + 1) / crop - 1));
            }
            return total;
        };
        let best = Math.round(travel / 2);
        const centerScore = score(best);
        let bestScore = centerScore;
        for (let start = 0; start <= travel; start++) {
            const value = score(start);
            if (value > bestScore) {
                best = start;
                bestScore = value;
            }
        }
        // Keep a balanced composition unless moving the crop clearly helps.
        return bestScore > centerScore * 1.15 ? best / travel : .5;
    }

    // Foundry sometimes pads a rectangular illustration to a transparent square.
    // Measure the opaque rectangle, keeping round tokens and cutouts intact.
    function portraitBounds(image, galleryRatio = 0) {
        const full = { x: 0, y: 0, w: 1, h: 1, focus: .5 };
        const ratio = image.naturalWidth / image.naturalHeight;
        if (ratio < .95 || (!galleryRatio && ratio > 1.05)) return full;
        const size = 128;
        const rows = Math.max(1, Math.round(size / ratio));
        const fallback = ratio > 1.05 ? full : null;
        try {
            const sample = document.createElement('canvas');
            sample.width = size;
            sample.height = rows;
            const context = sample.getContext('2d');
            if (!context) return fallback;
            context.drawImage(image, 0, 0, size, rows);
            const pixels = context.getImageData(0, 0, size, rows).data;
            let left = size, top = rows, right = 0, bottom = 0, area = 0;
            for (let y = 0; y < rows; y++) {
                for (let x = 0; x < size; x++) {
                    if (pixels[4 * (y * size + x) + 3] < 192) continue;
                    left = Math.min(left, x);
                    right = Math.max(right, x + 1);
                    top = Math.min(top, y);
                    bottom = Math.max(bottom, y + 1);
                    area++;
                }
            }
            const width = right - left, height = bottom - top;
            if (!area || area < .97 * width * height) {
                // A token or cutout already has its own outline. Keep the whole canvas.
                return !galleryRatio && area ? { ...full, cutout: true } : fallback;
            }
            const focus = galleryRatio && height >= 12 && width > height * 1.1
                ? landscapeFocus(pixels, size, left, top, width, height, galleryRatio)
                : .5;
            return { x: left / size, y: top / rows, w: width / size, h: height / rows, focus };
        } catch {
            return fallback;
        }
    }

    // In a dossier the frame follows the artwork's own aspect ratio.
    function fitAvatar(image, source = image) {
        const box = source?.naturalWidth && portraitBounds(source);
        image.classList.toggle('is-portrait-cutout', Boolean(box?.cutout));
        const padded = box && (box.w < 1 || box.h < 1);
        image.classList.toggle('has-portrait-inset', Boolean(padded));
        if (!padded) return;
        const width = source.naturalWidth * box.w;
        image.style.setProperty('--portrait-ratio', width / (source.naturalHeight * box.h));
        image.style.setProperty('--portrait-width', width + 'px');
        image.style.setProperty('--portrait-x', (box.w < 1 ? box.x / (1 - box.w) : .5) * 100 + '%');
        image.style.setProperty('--portrait-y', (box.h < 1 ? box.y / (1 - box.h) : .5) * 100 + '%');
    }

    function sizeMainImage(plate, main) {
        const sizeMedallion = () => {
            if (main.naturalWidth) {
                plate.style.setProperty('--medallion-size', Math.max(main.naturalWidth, main.naturalHeight) + 'px');
                main.classList.toggle('is-rectangular', Math.abs(main.naturalWidth / main.naturalHeight - 1) > .05);
            }
        };
        main.addEventListener('load', sizeMedallion);
        if (main.complete) sizeMedallion();
    }

    // Full cards already have a token underneath. Miniatures load one asset at a time.
    function decoratePortrait(plate, source, name, tokens = []) {
        if (!plate) return;
        plate.setAttribute('aria-hidden', 'true');
        plate.dataset.initial = Array.from(String(name || '').trim())[0] || '✦';
        const main = plate.querySelector('.img-main');
        if (main) sizeMainImage(plate, main);
        const sources = [...new Set([].concat(source, tokens).filter(Boolean))];
        if (!sources.length) return;
        const portrait = new Image();
        portrait.className = 'npc-portrait';
        portrait.alt = '';
        portrait.loading = 'lazy';
        portrait.decoding = 'async';
        portrait.fetchPriority = 'low';
        let index = 0;
        const loadNext = () => {
            const url = sources[index++];
            if (!url) return portrait.remove();
            if (url.startsWith(window.CriptaApp?.config?.workerOrigin + '/media/')) portrait.crossOrigin = 'anonymous';
            else portrait.removeAttribute('crossorigin');
            portrait.src = url;
        };
        portrait.onload = () => {
            const { naturalWidth: width, naturalHeight: height } = portrait;
            const small = Math.min(width, height) < 240 || Math.max(width, height) < 320;
            if (main && small) {
                portrait.remove();
                return;
            }
            const galleryRatio = 3 / 5;
            const framed = tokens.includes(sources[index - 1]) || (small && Math.min(width, height) < plate.clientWidth);
            const box = framed ? null : portraitBounds(portrait, galleryRatio);
            if (!box) {
                portrait.classList.add('is-framed');
            } else {
                if (box.w < 1 || box.h < 1) {
                    portrait.style.width = 100 / box.w + '%';
                    portrait.style.height = 100 / box.h + '%';
                    portrait.style.left = -100 * box.x / box.w + '%';
                    portrait.style.top = -100 * box.y / box.h + '%';
                }
                // Take a third of the vertical crop from above, capped at 2% of the artwork.
                const verticalCrop = 1 - (width * box.w) / (height * box.h * galleryRatio);
                const focusY = verticalCrop > 0 ? Math.min(1 / 3, .02 / verticalCrop) : 0;
                portrait.style.objectPosition = (box.x + box.w * box.focus) * 100 + '% ' + (box.y + box.h * focusY) * 100 + '%';
            }
            plate.classList.add('is-illustrated');
        };
        portrait.onerror = loadNext;
        plate.append(portrait);
        loadNext();
    }

    window.CriptaRosterMedia = Object.freeze({ init, initPortraitTilt, decoratePortrait, fitAvatar, tokenVideo, videoMarkup });
})();
