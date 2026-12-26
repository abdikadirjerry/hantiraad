import API from "./axios.js";
import {
  accountlessAgentRequestConfig,
  agentPropertyRequestConfig,
} from "./agentProperties.js";

export async function fetchAgentDashboardData({ role, accountId }) {
  const propertyConfig = agentPropertyRequestConfig(role, accountId);
  const [propertiesResponse, inquiriesResponse] = await Promise.all([
    API.get("/properties/agent/my-properties", propertyConfig),
    API.get("/inquiries/agent", accountlessAgentRequestConfig()),
  ]);

  return {
    properties: propertiesResponse.data,
    inquiries: inquiriesResponse.data,
  };
}
