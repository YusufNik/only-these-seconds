// SPDX-License-Identifier: Apache-2.0
// Both origins are deployed independently. Only a visitor opening the tour contacts GitHub.
const dialog = document.querySelector("#tour-dialog");
const screen = dialog.querySelector(".tour-screen");
const error = dialog.querySelector(".tour-error");

function openTour() {
  if (dialog.open) return;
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
  // Keep the published demo available until the v2 release goes live.
  video.addEventListener("error", () => {
    if (!dialog.open || !video.isConnected) return;
    const fallback = error.querySelector("a").href;
    if (video.src !== fallback) video.src = fallback;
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
  video.src = "https://github.com/YusufNik/only-these-seconds/releases/download/v2.0.0/only-these-seconds-demo.mp4";
}

for (const trigger of document.querySelectorAll("[data-open-tour]")) {
  trigger.addEventListener("click", openTour);
}
dialog.addEventListener("click", event => {
  if (event.target === dialog) dialog.close();
});
