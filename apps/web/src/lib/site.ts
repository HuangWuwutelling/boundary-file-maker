import config from "../../site.config.json";

/**
 * 站点信息。
 *
 * 全部来自 site.config.json —— 那个文件是部署配置的唯一来源，
 * 改它就能换部署位置，不用动代码。
 */
export const SITE = {
  name: config.name,
  /** 站点完整地址 */
  url: config.site,
  /** 部署路径，始终以 / 结尾 */
  base: import.meta.env.BASE_URL,
  /** GitHub 仓库链接 */
  repo: config.repo,
};
