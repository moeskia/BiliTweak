"use strict";

if (window.__BILI_ENHANCE_V2__) return;
Object.defineProperty(window, "__BILI_ENHANCE_V2__", { value: 1, enumerable: false });

const config = require("./config");
require("./hooks").install();
require("./live").install();
require("./share").install();
require("./styles").applyStyles();
require("./settings-panel").install();
const sponsorblock = require("./sponsorblock");
sponsorblock.install();
const driver = require("./driver");
config.onChange(driver.onSettingsChange);
config.onChange(sponsorblock.onSettingsChange);
config.state.cfgListening = config.listenCfg();
driver.install();

module.exports = {};
