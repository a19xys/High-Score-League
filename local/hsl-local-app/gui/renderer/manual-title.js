const params = new URLSearchParams(location.search);
document.documentElement.dataset.platform = params.get("platform");
const caption = document.querySelector(".window-titlebar__title");
caption.textContent = params.get("title") || document.title;
caption.title = caption.textContent;
