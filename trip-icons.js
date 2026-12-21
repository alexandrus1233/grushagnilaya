(() => {
  const icons = {
    plus: '<path d="M12 5v14M5 12h14"/>',
    archive: '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10h14V9m-9 4h4"/>',
    search: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4 4"/>',
    folder: '<path d="M3 19V6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v11z"/>',
    storage: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8m-8 4h8m-8 6h3"/>',
    clipboard: '<rect x="5" y="5" width="14" height="16" rx="2"/><rect x="9" y="3" width="6" height="4" rx="1" fill="#eef2ff"/><path d="M9 11h6m-6 4h6"/>',
    route: '<circle cx="6" cy="5" r="2"/><circle cx="18" cy="19" r="2"/><path d="M8 5h7a3.5 3.5 0 0 1 0 7h-6a3.5 3.5 0 0 0 0 7h7"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/>',
    mileage: '<path d="M4 19a10 10 0 1 1 16 0H4zM12 15l5-6M6 12h1m5-5v1"/><circle cx="12" cy="15" r="1"/>',
    calculator: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M9 11h.01M15 11h.01M9 15h.01M15 15h.01M9 18h.01M15 18h.01"/>',
    save: '<path d="M4 4h13l3 3v13H4zM8 4v5h7V4m-7 16v-7h8v7"/>',
    file: '<path d="M6 3h8l4 4v14H6zm8 0v5h4M9 12h6m-6 4h6"/>',
    print: '<path d="M7 8V3h10v5m-10 9H4V9h16v8h-3M7 13h10v8H7zm10-2h.01"/>',
    download: '<path d="M12 3v12m-4-4 4 4 4-4M5 16v4h14v-4"/>',
    expand: '<path d="M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5"/>',
    x: '<path d="m6 6 12 12M18 6 6 18"/>',
  }

  window.tripIcon = function (name) {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`
  }
})()
