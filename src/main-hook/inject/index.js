"use strict";

if (window.__BILI_TWEAK__) return;
Object.defineProperty(window, "__BILI_TWEAK__", { value: 1, enumerable: false });

const config = require("./config");
require("./hooks").install();
require("./live").install();
require("./share").install();
require("./comment-images").install();
require("./styles").applyStyles();
require("./settings-panel").install();
const sponsorblock = require("./sponsorblock");
sponsorblock.install();
const driver = require("./driver");
config.onChange(sponsorblock.onSettingsChange);
config.onChange(driver.onSettingsChange);
config.state.cfgListening = config.listenCfg();
driver.install();

module.exports = {};
