// SPDX-License-Identifier: Apache-2.0
// Optional local tour. Never substitute a recording of an earlier edition.
const dialog = globalThis.document?.querySelector("#tour-dialog");
const screen = dialog?.querySelector(".tour-screen");
const error = dialog?.querySelector(".tour-error");

function openTour() {
  if (!dialog || !screen || !error || dialog.open) return;
  const source = dialog.dataset.tourSrc || error.querySelector("a")?.href;
  if (!source) return;
  for (const audio of document.querySelectorAll("audio")) audio.pause();
  error.hidden = true;
  const video = document.createElement("video");
  video.controls = true;
  video.playsInline = true;
  video.preload = "metadata";
  video.poster = "./demo/demo-thumbnail.png";
  video.setAttribute("aria-label", "Only These Seconds product tour");
  const captions = document.createElement("track");
  captions.kind = "captions";
  captions.srclang = "en";
  captions.label = "English";
  captions.src = "./demo/tour.vtt";
  video.append(captions);
  video.addEventListener("error", () => {
    if (!dialog.open || !video.isConnected) return;
    const fallback = error.querySelector("a")?.href;
    if (fallback && video.src !== fallback) video.src = fallback;
    else error.hidden = false;
  });
  screen.append(video);
  dialog.addEventListener("close", () => {
    video.pause();
    video.removeAttribute("src");
    video.load();
    video.remove();
  }, { once: true });
  dialog.showModal();
  video.src = source;
}

for (const trigger of globalThis.document?.querySelectorAll("[data-open-tour]") ?? []) {
  trigger.addEventListener("click", openTour);
}
dialog?.addEventListener("click", event => {
  if (event.target === dialog) dialog.close();
});
