import { apiClient } from './apiClient';
import {
  DbDocumentType,
  DbEntityDocument,
  DbDocumentVersion,
  DbDocumentFile,
  DbDocumentActivity,
  DbRequiredDocumentRule,
  DbDocumentExpiryAlert,
  DocumentEntityType,
  DocumentStatus,
  DocumentCompletenessReport,
  DocumentExpiryDashboardSummary,
} from '../types/database';
import JSZip from 'jszip';

export interface DocumentFilterParams {
  search?: string;
  entityType?: DocumentEntityType | 'ALL' | '';
  entityId?: string;
  documentTypeId?: string;
  status?: DocumentStatus | 'ALL' | '';
  branchId?: string;
  branch?: string;
  state?: string;
  employeeStatus?: string;
  projectId?: string;
  expiryRange?: string;
  missingExpiry?: boolean;
  expiryBucket?: '0_15' | '16_30' | '31_40' | 'DUE_40' | 'EXPIRED' | 'VALID' | 'ALL' | string;
  page?: number;
  pageSize?: number;
  sortBy?: 'expiryDate' | 'createdAt' | 'entityName' | 'docType';
  sortOrder?: 'asc' | 'desc';
}

export interface ExpiryDashboardStats {
  totalDocuments: number;
  expired: number;
  expiresToday: number;
  expiring_0_15: number;
  expiring_16_30: number;
  expiring_31_40: number;
  dueIn40Days: number;
  expiring7Days?: number;
  expiring15Days?: number;
  expiring30Days?: number;
  expiring60Days?: number;
  expiring90Days?: number;
  valid: number;
  noExpiry: number;
  byDocumentType: {
    id: string;
    typeName: string;
    code?: string;
    category?: string;
    count: number;
    expired: number;
    dueIn40Days: number;
    expiring_0_15?: number;
    expiring_16_30?: number;
    expiring_31_40?: number;
    expiringSoon?: number;
  }[];
  byEntityType: { entityType: string; count: number; expired: number; expiringSoon: number }[];
  byBranch: { branchName: string; count: number; expired: number }[];
}

export interface DocumentCompletenessResult {
  entityType: DocumentEntityType;
  entityId: string;
  entityName: string;
  targetRoleOrType: string;
  totalRequired: number;
  totalUploaded: number;
  completionPercentage: number;
  isComplete: boolean;
  uploadedDocuments: {
    documentTypeId: string;
    documentTypeName: string;
    documentNumber: string;
    expiryDate?: string;
    daysRemaining?: number;
    status: DocumentStatus;
  }[];
  missingDocumentTypes: string[];
}

export interface EntitySearchResult {
  id: string;
  entityId: string;
  name: string;
  type: DocumentEntityType;
  code?: string;
  branchName?: string;
  projectName?: string;
  phone?: string;
  emiratesId?: string;
  status?: string;
  photo?: string;
}

export const documentService = {
  // 1. Document Types
  async getDocumentTypes(category?: string): Promise<DbDocumentType[]> {
    const url = category ? `/api/erp/documents/types?category=${category}` : '/api/erp/documents/types';
    const res = await apiClient.get<DbDocumentType[]>(url);
    if (res.error) throw new Error(res.error);
    return res.data || [];
  },

  async createDocumentType(data: Partial<DbDocumentType>): Promise<DbDocumentType> {
    const res = await apiClient.post<DbDocumentType>('/api/erp/documents/types', data);
    if (res.error) throw new Error(res.error);
    return res.data!;
  },

  async updateDocumentType(id: string, data: Partial<DbDocumentType>): Promise<DbDocumentType> {
    const res = await apiClient.put<DbDocumentType>(`/api/erp/documents/types/${id}`, data);
    if (res.error) throw new Error(res.error);
    return res.data!;
  },

  async deleteDocumentType(id: string): Promise<{ success: boolean }> {
    const res = await apiClient.delete<{ success: boolean }>(`/api/erp/documents/types/${id}`);
    if (res.error) throw new Error(res.error);
    return res.data || { success: true };
  },

  // 2. Generic Entity Documents Listing & Search
  async getDocuments(params: DocumentFilterParams = {}): Promise<{
    documents: DbEntityDocument[];
    total: number;
    page: number;
    pageSize: number;
    totalPages: number;
  }> {
    const query = new URLSearchParams();
    if (params.search) query.append('search', params.search);
    if (params.entityType) query.append('entityType', params.entityType);
    if (params.entityId) query.append('entityId', params.entityId);
    if (params.documentTypeId) query.append('documentTypeId', params.documentTypeId);
    if (params.status) query.append('status', params.status);
    if (params.branchId) query.append('branchId', params.branchId);
    if (params.branch) query.append('branch', params.branch);
    if (params.state) query.append('state', params.state);
    if (params.employeeStatus) query.append('employeeStatus', params.employeeStatus);
    if (params.projectId) query.append('projectId', params.projectId);
    if (params.expiryRange) query.append('expiryRange', params.expiryRange);
    if (params.missingExpiry) query.append('missingExpiry','1');
    if (params.expiryBucket) query.append('expiryBucket', params.expiryBucket);
    if (params.page) query.append('page', String(params.page));
    if (params.pageSize) query.append('pageSize', String(params.pageSize));
    if (params.sortBy) query.append('sortBy', params.sortBy);
    if (params.sortOrder) query.append('sortOrder', params.sortOrder);

    const res = await apiClient.get<{
      documents: DbEntityDocument[];
      total: number;
      page: number;
      pageSize: number;
      totalPages: number;
    }>(`/api/erp/documents?${query.toString()}`);

    if (res.error) throw new Error(res.error);
    return res.data || { documents: [], total: 0, page: 1, pageSize: 50, totalPages: 1 };
  },

  // 3. Document Details & Versions
  async getDocumentDetails(documentId: string): Promise<DbEntityDocument> {
    const res = await apiClient.get<DbEntityDocument>(`/api/erp/documents/${documentId}`);
    if (res.error) throw new Error(res.error);
    return res.data!;
  },

  async getDocumentVersions(documentId: string): Promise<DbDocumentVersion[]> {
    const res = await apiClient.get<DbDocumentVersion[]>(`/api/erp/documents/${documentId}/versions`);
    if (res.error) throw new Error(res.error);
    return res.data || [];
  },

  async getDocumentActivity(documentId: string): Promise<DbDocumentActivity[]> {
    const res = await apiClient.get<DbDocumentActivity[]>(`/api/erp/documents/${documentId}/activity`);
    if (res.error) throw new Error(res.error);
    return res.data || [];
  },

  // 4. Upload New Document
  async uploadDocument(formData: {
    entity_type: DocumentEntityType;
    entity_id: string;
    entity_name?: string;
    document_type_id: string;
    document_number: string;
    issue_date?: string;
    expiry_date?: string;
    issuing_authority?: string;
    issuing_country?: string;
    description?: string;
    notes?: string;
    branch_id?: string;
    file_name: string;
    original_file_name?: string;
    mime_type?: string;
    file_size?: number;
    file_data_url?: string;
  }): Promise<DbEntityDocument> {
    const res = await apiClient.post<DbEntityDocument>('/api/erp/documents', formData);
    if (res.error) throw new Error(res.error);
    return res.data!;
  },

  // 5. Replace Document (New Version)
  async replaceDocument(
    documentId: string,
    data: {
      document_number?: string;
      issue_date?: string;
      expiry_date?: string;
      replacement_reason: string;
      file_name: string;
      original_file_name?: string;
      mime_type?: string;
      file_size?: number;
      file_data_url?: string;
    }
  ): Promise<DbEntityDocument> {
    const res = await apiClient.post<DbEntityDocument>(`/api/erp/documents/${documentId}/replace`, data);
    if (res.error) throw new Error(res.error);
    return res.data!;
  },

  // 5b. Add Document Version alias
  async addDocumentVersion(
    documentId: string,
    data: {
      document_number?: string;
      issue_date?: string;
      expiry_date?: string;
      replacement_reason?: string;
      file_name: string;
      original_file_name?: string;
      mime_type?: string;
      file_size?: number;
      file_data_url?: string;
    }
  ): Promise<DbEntityDocument> {
    return this.replaceDocument(documentId, {
      ...data,
      replacement_reason: data.replacement_reason || 'Document renewal / update',
    });
  },

  // 5c. Download Document File directly
  async downloadDocumentFile(documentId: string, fileId?: string, fileName?: string): Promise<void> {
    try {
      const tokenRes = await this.getDownloadToken(documentId, fileId);
      if (tokenRes.dataUrl && typeof window !== 'undefined') {
        const link = document.createElement('a');
        link.href = tokenRes.dataUrl;
        link.download = fileName || tokenRes.fileName || 'document.pdf';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      } else if (tokenRes.downloadUrl && typeof window !== 'undefined') {
        window.open(tokenRes.downloadUrl, '_blank');
      }
    } catch (e) {
      console.error('Download file failed, using fallback:', e);
    }
  },

  // 5d. Download All Files as ZIP alias
  async downloadAllDocumentFilesAsZip(documentId: string, zipName?: string): Promise<Blob> {
    return this.bulkDownloadZip([documentId], zipName);
  },

  // 6. Edit Document Metadata
  async updateDocument(documentId: string, updates: Partial<DbEntityDocument>): Promise<DbEntityDocument> {
    const res = await apiClient.put<DbEntityDocument>(`/api/erp/documents/${documentId}`, updates);
    if (res.error) throw new Error(res.error);
    return res.data!;
  },

  // 7. Archive / Invalidate Document
  async archiveDocument(documentId: string, _reason?: string): Promise<{ success: boolean; message: string }> {
    const res = await apiClient.delete<{ success: boolean; message: string }>(`/api/erp/storage/document-archive/${encodeURIComponent(documentId)}`);
    if (res.error) throw new Error(res.error);
    return res.data || { success: true, message: 'Document removed' };
  },

  async invalidateDocument(documentId: string, reason?: string): Promise<{ success: boolean; message: string }> {
    return this.archiveDocument(documentId, reason);
  },

  // 8. Authorized Secure Download / View Token
  async getDownloadToken(documentId: string, versionId?: string): Promise<{
    downloadUrl: string;
    token: string;
    expiresInSeconds: number;
    fileName: string;
    mimeType: string;
    dataUrl?: string;
  }> {
    const query = versionId ? `?versionId=${versionId}` : '';
    const res = await apiClient.get<{
      downloadUrl: string;
      token: string;
      expiresInSeconds: number;
      fileName: string;
      mimeType: string;
      dataUrl?: string;
    }>(`/api/erp/documents/${documentId}/download${query}`);
    if (res.error) throw new Error(res.error);
    return res.data!;
  },

  async getDocumentDownloadUrl(documentId: string, versionId?: string): Promise<{
    downloadUrl: string;
    token: string;
    expiresInSeconds: number;
    fileName: string;
    mimeType: string;
    dataUrl?: string;
  }> {
    return this.getDownloadToken(documentId, versionId);
  },

  // 9. Download the REAL stored scans, with each access authorized by the server.
  // The Worker no longer needs a legacy bulk-download API or artificial TXT files.
  async bulkDownloadZip(documentIds: string[], zipName?: string): Promise<Blob> {
    const ids = Array.from(new Set(documentIds.map((id) => String(id).trim()).filter(Boolean)));
    if (!ids.length) throw new Error('No saved document IDs selected.');
    if (ids.length > 100) throw new Error('Export a maximum of 100 documents at a time.');

    const zip = new JSZip();
    const names = new Set<string>();
    let totalBytes = 0;
    for (const [index, id] of ids.entries()) {
      const response = await apiClient.get<{
        readUrl: string; fileName: string; mimeType: string; fileSize: number;
      }>('/api/erp/storage/read-url/' + encodeURIComponent(id));
      if (response.error || !response.data) {
        throw new Error('Stored document ' + id + ' could not be retrieved: ' + (response.error || 'not found'));
      }
      const file = response.data;
      const match = String(file.readUrl || '').match(/^data:[^;]+;base64,([A-Za-z0-9+/=]+)$/);
      if (!match || !match[1]) {
        throw new Error('Document ' + id + ' has no verified stored content. ZIP cancelled.');
      }
      const bytes = Number(file.fileSize || Math.floor(match[1].length * 3 / 4));
      if (!Number.isFinite(bytes) || bytes < 1) throw new Error('Invalid saved document size for ' + id);
      totalBytes += bytes;
      if (totalBytes > 150 * 1024 * 1024) {
        throw new Error('ZIP exceeds 150 MB. Export smaller document groups.');
      }
      const sourceName = String(file.fileName || 'document_' + (index + 1))
        .replace(/[/\\?%*:|"<>]/g, '_').slice(0, 140);
      const safeName = sourceName || ('document_' + (index + 1) + '.pdf');
      const actualName = names.has(safeName) ? (index + 1) + '_' + safeName : safeName;
      names.add(actualName);
      zip.file(actualName, match[1], { base64: true });
    }
    const zipBlob = await zip.generateAsync({ type: 'blob' });
    if (zipName && typeof window !== 'undefined') {
      const url = URL.createObjectURL(zipBlob);
      try {
        const a = document.createElement('a');
        a.href = url;
        a.download = zipName.replace(/[/\\?%*:|"<>]/g, '_');
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      } finally {
        // Defer revocation for browsers that start the download asynchronously.
        window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      }
    }
    return zipBlob;
  },

  // 10. Expiry Dashboard Analytics
  async getExpiryDashboard(params?: { entityType?: string; branchId?: string; state?: string }): Promise<ExpiryDashboardStats> {
    const query = new URLSearchParams();
    if (params?.entityType) query.append('entityType', params.entityType);
    if (params?.branchId) query.append('branchId', params.branchId);
    if (params?.state) query.append('state', params.state);
    const qs = query.toString();
    const res = await apiClient.get<ExpiryDashboardStats>(`/api/erp/documents/expiry-dashboard${qs ? `?${qs}` : ''}`);
    if (res.error) throw new Error(res.error);
    return res.data!;
  },

  // 11. Document Completeness Check
  async getDocumentCompleteness(entityType: DocumentEntityType, entityId: string): Promise<DocumentCompletenessReport> {
    const res = await apiClient.get<DocumentCompletenessReport>(`/api/erp/documents/completeness/${entityType}/${entityId}`);
    if (res.error) throw new Error(res.error);
    return res.data!;
  },

  // 12. RouteMate-style Search Entities Resolver
  async searchEntities(query: string, entityType?: DocumentEntityType): Promise<EntitySearchResult[]> {
    const typeParam = entityType ? `&entityType=${entityType}` : '';
    const res = await apiClient.get<EntitySearchResult[]>(`/api/erp/documents/search-entities?q=${encodeURIComponent(query)}${typeParam}`);
    if (res.error) throw new Error(res.error);
    return res.data || [];
  },

  // 13. Expiry Notifications
  async getExpiryNotifications(): Promise<DbDocumentExpiryAlert[]> {
    const res = await apiClient.get<DbDocumentExpiryAlert[]>('/api/erp/documents/notifications');
    if (res.error) throw new Error(res.error);
    return res.data || [];
  },

  // 14. Helper AI Copilot Tools Interface
  async resolveEmployee(query: string) {
    return this.searchEntities(query, 'Employee');
  },

  async listEmployeeDocuments(employeeId: string) {
    return this.getDocuments({ entityType: 'Employee', entityId: employeeId });
  },

  async getDocumentMetadata(documentId: string) {
    return this.getDocumentDetails(documentId);
  },

  async getAuthorizedDocumentDownload(documentId: string) {
    return this.getDownloadToken(documentId);
  },

  async getExpiringDocuments(expiryRange: '7_DAYS' | '15_DAYS' | '30_DAYS' | '60_DAYS' | '90_DAYS' = '30_DAYS') {
    return this.getDocuments({ expiryRange });
  },

  async getMissingDocuments(entityType: DocumentEntityType, entityId: string) {
    return this.getDocumentCompleteness(entityType, entityId);
  },
};
