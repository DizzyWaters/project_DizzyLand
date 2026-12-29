export const handbookHeading = "The Adventurer’s Handbook";

export const pages = {
  home: {
    path: "/",
    title: "DizzyLand | Training Dungeon",
    description: "Guide the Warrior across a 5 × 3 board and defeat the Zombie in DizzyLand’s turn-based Training Dungeon.",
    breadcrumb: "Home",
    indexable: true,
  },
  guide: {
    path: "/guide",
    title: `${handbookHeading} | DizzyLand`,
    description: "Learn to move, fight the Zombie and resume a saved dungeon run. Explore a historical helmet and shield through Europeana.",
    breadcrumb: "Guide",
    indexable: true,
  },
  play: {
    path: "/play",
    title: "DizzyLand | Play Dungeon",
    description: "Sign in to start the Warrior’s Training Dungeon or continue your last saved encounter.",
    breadcrumb: "Play",
    indexable: false,
  },
  profile: {
    path: "/profile",
    title: "DizzyLand | Adventurer’s Record",
    description: "Sign in to view your private dungeon statistics and browse the outcomes of your completed encounters.",
    breadcrumb: "Profile",
    indexable: false,
  },
  login: {
    path: "/login",
    title: "DizzyLand | Sign in",
    description: "Sign in to your DizzyLand account to resume your saved dungeon run or view your Adventurer’s Record.",
    breadcrumb: "Sign in",
    indexable: false,
  },
  register: {
    path: "/register",
    title: "DizzyLand | Create account",
    description: "Create a DizzyLand account to save your Training Dungeon progress and keep a personal battle history.",
    breadcrumb: "Create account",
    indexable: false,
  },
} as const;

export type Page = keyof typeof pages;

export function pageFromPath(pathname: string): Page {
  const path = pathname.replace(/\/$/, "") || "/";
  return (Object.keys(pages) as Page[]).find((page) => pages[page].path === path) ?? "home";
}

type HeadTag = { tag: "meta" | "link"; attributes: Record<string, string> };

export function getPageMetadata(page: Page, siteUrl: string, artworkPath: string) {
  const { path, title, description, indexable } = pages[page];
  const tags: HeadTag[] = [
    { tag: "meta", attributes: { name: "description", content: description } },
    { tag: "meta", attributes: { name: "robots", content: indexable ? "index, follow" : "noindex, follow" } },
  ];

  if (indexable) {
    const url = new URL(path, siteUrl).href;
    const openGraph = {
      "og:type": "website",
      "og:site_name": "DizzyLand",
      "og:title": title,
      "og:description": description,
      "og:url": url,
      "og:image": new URL(artworkPath, siteUrl).href,
      "og:image:alt": "DizzyLand’s illustrated fantasy landscape",
    };
    tags.push({ tag: "link", attributes: { rel: "canonical", href: url } });
    for (const [property, content] of Object.entries(openGraph)) {
      tags.push({ tag: "meta", attributes: { property, content } });
    }
  }

  return { title, tags };
}
