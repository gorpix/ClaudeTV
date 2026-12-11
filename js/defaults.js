/*
 * Fill this in on your PC before building, so you don't have to type URLs with the remote.
 * Anything you later change in the app's Settings screen is saved on the TV and wins over this file
 * (Settings > "Reset to defaults file" brings these values back).
 *
 * source: "m3u"    -> uses m3uUrl
 *         "xtream" -> uses xtServer / xtUser / xtPass (adds Movies and Series tabs)
 */
window.APP_DEFAULTS = {
  // Built-in free channels (iptv-org + Free-TV, checked by tools/check_free_channels.py), grouped by country.
  // Shown after your own provider's channels. "off" hides them.
  freeTv: "on",
  freeGuide: "on",      // programme guide for free channels
  quality: "best",      // "best" = start at top quality, "lock" = top quality only, "auto"

  source: "m3u",

  // M3U playlist link, e.g. "http://provider.example/get.php?username=U&password=P&type=m3u_plus"
  m3uUrl: "",

  // Xtream Codes login, e.g. server "http://provider.example:8080"
  xtServer: "",
  xtUser: "",
  xtPass: "",
  xtFormat: "ts",      // live stream container: "ts" (lowest delay) or "m3u8" (HLS, sometimes more stable)

  // Optional XMLTV guide URL (plain .xml, not .xml.gz). Leave empty to use the playlist's own
  // url-tvg header (M3U) or the provider's built-in guide (Xtream).
  epgUrl: "",

  // Shift guide times if they're off by a whole number of hours (e.g. -60 or 60).
  epgOffsetMin: 0,

  // IMDb / Rotten Tomatoes / Metacritic ratings for Movies and Series (Xtream).
  // Free key (1,000 lookups a day): https://www.omdbapi.com/apikey.aspx
  omdbKey: "",
  posterRatings: "on", // "on": also fetch ratings for posters on screen; "off": only on the details page

  // Online subtitles for Movies and Series (OpenSubtitles.com).
  // Free API key: create an account, then https://www.opensubtitles.com/consumers
  // Username/password are optional; logging in raises the daily download limit.
  subLangs: "en",      // preferred languages in order, e.g. "en,sl,hr"
  osKey: "",
  osUser: "",
  osPass: "",
  subSize: "medium",   // "small" | "medium" | "large"

  // When a channel or film has several audio languages, play this one (first match wins), e.g. "en,hr".
  audioLangs: "en"
};
