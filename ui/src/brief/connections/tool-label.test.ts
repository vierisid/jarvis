import { expect, test } from "bun:test";
import { toolLabel } from "./ServicePage";

test("a tool's name reads as words, without the name of the app it belongs to", () => {
  expect([toolLabel("notion-create-pages", "Notion"), toolLabel("listIssues", "Linear"), toolLabel("linear_list_issues", "Linear"), toolLabel("mcp.search_files"), toolLabel("notion")])
    .toEqual(["Create pages", "List issues", "List issues", "Search files", "Notion"]);
});
