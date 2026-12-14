/* Apply the saved theme before first paint so there is no flash of light UI. */
(function () {
  try {
    var p = localStorage.getItem("erp-agent-saas.theme");
    var dark =
      p === "dark" ||
      ((p === null || p === "auto") &&
        window.matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
  } catch (e) {
    /* storage unavailable: keep the default light theme */
  }
})();
