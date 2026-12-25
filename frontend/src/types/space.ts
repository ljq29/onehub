export interface PersonalGroupDto {
  id: string;
  slug: string;
  title: string;
  isDefault: boolean;
  enabled: boolean;
  owner: string;
  description?: string;
  instructions?: string;
  skillsDelivery?: string;
  servers: string[];
  visibility: string;
  path: string;
  endpointUrl: string;
  openapiUrl: string;
  setupPath: string;
  setupUrl: string;
  toolsCount: number;
  serverCount: number;
  onlineServerCount: number;
  updatedAt?: string;
}

export interface PersonalSpaceDto {
  username: string;
  isAdmin: boolean;
  subscriptions: string[];
  smartEnabled: boolean;
  defaultGroup: PersonalGroupDto;
  customGroups: PersonalGroupDto[];
}

export interface PersonalServerEndpointDto {
  name: string;
  displayName?: string;
  description?: string;
  version?: string;
  type?: string;
  tags: string[];
  visibility: string;
  subscribed: boolean;
  serverEnabled: boolean;
  serverStatus: string;
  toolsCount: number;
  promptsCount: number;
  resourcesCount: number;
  path: string;
  endpointUrl: string;
  openapiUrl: string;
  setupPath: string;
  setupUrl: string;
}

export interface EndpointTestResult {
  ok: boolean;
  latencyMs: number;
  toolsCount: number;
  sampleTools: string[];
  serverCount: number;
  onlineServerCount: number;
  serverStatuses: Array<{ name: string; enabled: boolean; status: string; toolsCount: number }>;
}
