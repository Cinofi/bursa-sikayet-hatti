"use strict";
try {
  var savedTheme = localStorage.getItem("bsh-theme");
  if (savedTheme === "dark" || savedTheme === "light") {
    document.documentElement.dataset.theme = savedTheme;
  }
} catch (e) {}
