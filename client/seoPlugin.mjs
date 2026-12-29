import { getPageMetadata, pageFromPath, pages } from "./src/seo.ts";

const artworkPath = "src/assets/platform/dizzyland-home-wide.webp";
const metadataMarker = "<!-- route metadata -->";

function escapeMarkup(value) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function withMetadata(html, page, siteUrl, image) {
  const { title, tags } = getPageMetadata(page, siteUrl, image);
  const head = [`<title>${escapeMarkup(title)}</title>`];
  for (const { tag, attributes } of tags) {
    const props = Object.entries(attributes).map(([name, value]) => `${name}="${escapeMarkup(value)}"`);
    head.push(`<${tag} data-route-meta ${props.join(" ")}>`);
  }
  return html.replace(metadataMarker, () => head.join("\n    "));
}

export function routeMetadataPlugin(siteUrl) {
  const routePages = Object.entries(pages);
  const locations = routePages.filter(([, page]) => page.indexable)
    .map(([, page]) => `  <url><loc>${escapeMarkup(new URL(page.path, siteUrl).href)}</loc></url>`);
  const crawlerFiles = {
    "robots.txt": {
      type: "text/plain",
      source: `User-agent: *\nAllow: /\nSitemap: ${new URL("/sitemap.xml", siteUrl).href}\n`,
    },
    "sitemap.xml": {
      type: "application/xml",
      source: ['<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', ...locations, "</urlset>", ""].join("\n"),
    },
  };

  return {
    name: "dizzyland-route-metadata",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = request.url?.split("?")[0].slice(1);
        if ((request.method === "GET" || request.method === "HEAD") && Object.hasOwn(crawlerFiles, path)) {
          const file = crawlerFiles[path];
          response.setHeader("Content-Type", `${file.type}; charset=utf-8`);
          response.end(request.method === "HEAD" ? undefined : file.source);
          return;
        }
        next();
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use((request, _response, next) => {
        const path = request.url?.split("?")[0];
        const page = path?.endsWith("/") && pages[pageFromPath(path)];
        if (page && page.path !== "/") request.url = `${page.path}.html`;
        next();
      });
    },
    transformIndexHtml(html, context) {
      if (!context.server) return;
      const path = (context.originalUrl ?? context.path).split("?")[0];
      return withMetadata(html, pageFromPath(path), siteUrl, `/${artworkPath}`);
    },
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        const index = bundle["index.html"];
        const artwork = Object.values(bundle).find((asset) => asset.type === "asset" &&
          asset.originalFileNames.includes(artworkPath));
        if (index?.type !== "asset" || typeof index.source !== "string" ||
            !index.source.includes(metadataMarker) || !artwork) {
          this.error("The HTML template and approved social artwork are required to generate route metadata.");
        }
        const html = index.source;
        const image = `/${artwork.fileName}`;
        index.source = withMetadata(html, "home", siteUrl, image);
        for (const [page, { path }] of routePages) {
          if (page !== "home") {
            this.emitFile({ type: "asset", fileName: `${path.slice(1)}.html`,
              source: withMetadata(html, page, siteUrl, image) });
          }
        }
        for (const [fileName, { source }] of Object.entries(crawlerFiles)) {
          this.emitFile({ type: "asset", fileName, source });
        }
      },
    },
  };
}
