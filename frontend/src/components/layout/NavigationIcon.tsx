const navigationPaths: Record<string, string> = {
  "dashboard": "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  "memos": "M6 3h9l4 4v14H6z M14 3v5h5 M9 12h7 M9 16h7",
  "review": "M8 4h8v3H8z M7 5H5v16h14V5h-2 M9 13l2 2 4-5",
  "incomplete": "M12 3L2 21h20z M12 9v5 M12 17v1",
  "reports": "M4 20h16 M6 16V9h3v7 M11 16V4h3v12 M16 16V7h3v9",
  "master": "M3 6c0-5 18-5 18 0s-18 5-18 0 M3 6v6c0 5 18 5 18 0V6 M3 12v6c0 5 18 5 18 0v-6",
  "analytics": "M12 3v9h9 A9 9 0 1 1 12 3 M15 3a9 9 0 0 1 6 6h-6z",
  "admin": "M12 3v3 M12 18v3 M3 12h3 M18 12h3 M5 5l2 2 M17 17l2 2 M19 5l-2 2 M7 17l-2 2 M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10"
}

export function NavigationIcon({view}:{view:string}) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d={navigationPaths[view]}/></svg>;
}
