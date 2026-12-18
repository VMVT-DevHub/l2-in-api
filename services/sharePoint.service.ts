'use strict';
import Moleculer, { Context, RestSchema } from 'moleculer';
import { Action, Method, Service } from 'moleculer-decorators';
import { MetaSession, throwNotFoundError, throwUploadError } from '../types';

type certType = 'ser' | 'vet'; //first 3 letters  of the req name

@Service({
  name: 'sharepoint',
  settings: {
    baseUrl: 'https://graph.microsoft.com/v1.0/drives',
  },
})
export default class SharePointService extends Moleculer.Service {
  @Method
  getCacher() {
    const cacher = this.broker.cacher;
    if (!cacher) {
      throw new Error('SharePoint token cache is not available: broker cacher is not configured');
    }
    return cacher;
  }

  @Method
  async authenticate(certType: certType) {
    const url = `https://login.microsoftonline.com/${process.env.SHARE_POINT_TENANT_ID}/oauth2/v2.0/token`;

    const credentials = {
      ser: {
        clientId: process.env.SHARE_POINT_CLIENT_ID,
        clientSecret: process.env.SHARE_POINT_CLIENT_SECRET,
      },
      vet: {
        clientId: process.env.SHARE_POINT_CLIENT_ID_VET,
        clientSecret: process.env.SHARE_POINT_CLIENT_SECRET_VET,
      },
    };

    const creds = credentials[certType];

    if (!creds?.clientId || !creds?.clientSecret) {
      throw new Error(`Missing SharePoint credentials for certType: ${certType}`);
    }

    const postData = new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      scope: 'https://graph.microsoft.com/.default',
    });

    const response: any = await this.broker.call(
      'http.post',
      {
        url: url,
        opt: {
          responseType: 'json',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: postData.toString(),
        },
      },
      {
        timeout: 0,
      },
    );

    const { token_type, expires_in, access_token } = response;

    await this.getCacher().set(
      `${this.name}_${certType}.token`,
      { token: `${token_type} ${access_token}` },
      expires_in - 60,
    );
  }

  @Method
  async getToken(certType: certType = 'ser') {
    // await this.broker.cacher.del(`${this.name}_${certType}.token`);
    const tokenKey = `${this.name}_${certType}.token`;
    let sharePointToken = (await this.getCacher().get(tokenKey))?.token;
    if (!sharePointToken) {
      await this.authenticate(certType);
      sharePointToken = (await this.getCacher().get(tokenKey))?.token;
    }

    return sharePointToken;
  }

  /**
   * Fetches a fresh download URL for a SharePoint file using its itemId (file ID).
   * @param itemId The SharePoint file ID (itemId)
   * @returns The direct download URL for the file
   */
  @Method
  async getDownloadUrl(itemId: string, certType: certType): Promise<string> {
    const token = await this.getToken(certType);

    const requestEnvDrive = {
      ser: process.env.SHARE_POINT_DRIVE_ID_PRIEDAI_IN,
      vet: process.env.SHARE_POINT_DRIVE_ID_VET || process.env.SHARE_POINT_DRIVE_ID_PRIEDAI_IN,
    };

    const url = `${this.settings.baseUrl}/${requestEnvDrive[certType]}/items/${itemId}`;
    console.log(url);
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: token,
        'Content-Type': 'application/json',
      },
    });
    if (!response.ok) {
      throw new Error(`Failed to fetch file info: ${response.status}`);
    }
    const data = await response.json();
    if (!data['@microsoft.graph.downloadUrl']) {
      throw new Error('Download URL not found in response');
    }
    return data['@microsoft.graph.downloadUrl'];
  }

  @Method
  async getDecisionDownloadUrl(itemId: string, certType: certType): Promise<string> {
    const token = await this.getToken(certType);

    const requestEnvDrive = {
      ser: process.env.SHARE_POINT_DRIVE_ID,
      vet: process.env.SHARE_POINT_DECISION_DRIVE_ID_VET,
    };

    const url = `${this.settings.baseUrl}/${requestEnvDrive[certType]}/root:/${itemId}:/children?$expand=listItem($expand=fields($select=documentType))`;

    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: token,
        'Content-Type': 'application/json',
      },
    });
    if (!response.ok) {
      throw new Error(`Failed to fetch file info: ${response.status}`);
    }
    const data = await response.json();

    const decisionFile = data?.value.find(
      (item: any) => item.listItem.fields.documentType == 'Sprendimas',
    );

    return decisionFile['@microsoft.graph.downloadUrl'];
  }

  @Method
  async getExportCertificateDownloadUrl(certNo: string): Promise<string> {
    const token = await this.getToken('ser');

    const requestEnvDrive = {
      ser: process.env.SHARE_POINT_DRIVE_ID_PRIEDAI,
      vet: process.env.SHARE_POINT_DECISION_DRIVE_ID_VET,
    };

    const url = `${this.settings.baseUrl}/${requestEnvDrive['ser']}/root:/${encodeURIComponent(
      certNo,
    )}:/children?$expand=listItem($expand=fields($select=documentType))`;

    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: token,
        'Content-Type': 'application/json',
      },
    });

    if (response.status === 404) {
      throwNotFoundError('Certificate file not found.');
    }
    if (!response.ok) {
      throw new Error(`Failed to fetch file info: ${response.status}`);
    }

    const data = await response.json();

    const certificateFile = (data?.value || []).find((item: any) => {
      const fields = item?.listItem?.fields || {};
      return (fields.documentType || fields.DocumentType) === 'Sertifikatas';
    });

    if (!certificateFile?.['@microsoft.graph.downloadUrl']) {
      throwNotFoundError('Certificate file not found.');
    }

    return certificateFile['@microsoft.graph.downloadUrl'];
  }

  @Method
  async uploadChunks(uploadUrl: string, fileStream: any, fileSize: string, requestId: string) {
    const fullFileSize = Number(fileSize);
    const chunkSize = 327680 * 15; // ~4.9mb
    let currentAmountSent = 0;

    async function streamToBuffer(stream: NodeJS.ReadableStream) {
      const chunks: Uint8Array[] = [];
      let totalLength = 0;
      for await (const chunk of stream) {
        const bytes =
          typeof chunk === 'string'
            ? new TextEncoder().encode(chunk)
            : new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
        chunks.push(bytes);
        totalLength += bytes.length;
      }
      const result = new Uint8Array(totalLength);
      let offset = 0;
      for (const bytes of chunks) {
        result.set(bytes, offset);
        offset += bytes.length;
      }
      return result;
    }

    const fileBuffer = await streamToBuffer(fileStream);

    let responseData;

    while (currentAmountSent < fullFileSize) {
      const chunkEnd = Math.min(currentAmountSent + chunkSize, fileBuffer.length);

      try {
        const chunk = fileBuffer.subarray(currentAmountSent, chunkEnd);
        const response = await fetch(uploadUrl, {
          method: 'PUT',
          headers: {
            'Content-Length': `${chunk.length}`,
            'Content-Range': `bytes ${currentAmountSent}-${chunkEnd - 1}/${fullFileSize}`,
          },
          body: chunk,
        });

        if (!response.ok) {
          throwUploadError(response.status);
        }
        responseData = await response.json();
        currentAmountSent += chunk.length;
      } catch (e) {
        console.log(e);
        throwUploadError();
      }
    }

    const { name, id, webUrl: url, size } = responseData;

    return { name, url, size, requestId: Number(requestId), sharepointFileId: id };
  }
  @Method
  async createFile(
    token: string,
    fileStream: any,
    fileSize: any,
    mimeType: string,
    name: string,
    requestId: string,
    certType: certType,
  ) {
    const requestEnvDrive = {
      ser: process.env.SHARE_POINT_DRIVE_ID_PRIEDAI_IN,
      vet: process.env.SHARE_POINT_DRIVE_ID_VET || process.env.SHARE_POINT_DRIVE_ID_PRIEDAI_IN,
    };
    name = name.replace(/["#%*:<>?/\\|]+|[.\s]+$|^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/gi, '-');

    const uploadUrl = `${this.settings.baseUrl}/${requestEnvDrive[certType]}/root:/${requestId}/${name}:/createUploadSession`;
    try {
      const response = await fetch(uploadUrl, {
        method: 'POST',
        headers: {
          Authorization: token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          item: {
            '@microsoft.graph.conflictBehavior': 'replace',
            name: name,
          },
        }),
      });

      if (!response.ok) {
        throwUploadError(response.status);
      }

      const responseData: any = await response.json();
      const { uploadUrl: fileUploadUrl, expirationDateTime } = responseData;

      return this.uploadChunks(fileUploadUrl, fileStream, fileSize, requestId);
    } catch (error) {
      throwUploadError();
    }
  }

  @Action({
    rest: <RestSchema>{
      method: 'POST',
      path: '/createFiles/:requestId',
      type: 'multipart',
    },
    timeout: 0,
  })
  async createFiles(
    ctx: Context<
      {},
      {
        filename: string;
        mimetype: string;
        $params: { requestId: string; fileSize: string; certType: certType };
        fields: any;
      } & MetaSession
    >,
  ) {
    const fileStream = ctx.params;
    const fileName = ctx?.meta?.filename ?? '';
    const mimeType = ctx?.meta?.mimetype ?? '';
    const requestId = ctx?.meta?.['$params']?.requestId ?? '';
    const fileSize = ctx?.meta?.['$params']?.fileSize ?? '';
    const certType = ctx?.meta?.['$params']?.certType ?? 'ser';
    const token = await this.getToken(certType);

    return this.createFile(token, fileStream, fileSize, mimeType, fileName, requestId, certType);
  }

  @Method
  async uploadFile(
    token: string,
    fileStream: any,
    mimeType: string,
    name: string,
    requestId: string,
  ) {
    name = name.replace(/["#%*:<>?/\\|]+|[.\s]+$|^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/gi, '-');

    const uploadUrl = `${this.settings.baseUrl}/${process.env.SHARE_POINT_DRIVE_ID}/root:/${requestId}/${name}:/content`;

    try {
      const response = await fetch(uploadUrl, {
        method: 'PUT',
        headers: {
          Authorization: token,
          'Content-Type': mimeType,
        },
        body: fileStream,
        //@ts-ignore
        duplex: 'half',
      });

      if (!response.ok) {
        throwUploadError(response.status);
      }

      const responseData = await response.json();
      const { id, size, '@microsoft.graph.downloadUrl': url } = responseData;

      return { name, url, size, requestId: Number(requestId), sharepointFileId: id };
    } catch {
      throwUploadError();
    }
  }

  @Action({
    rest: <RestSchema>{
      method: 'POST',
      path: '/upload/:requestId',
      type: 'multipart',
    },
    timeout: 0,
  })
  async uploadFiles(
    ctx: Context<
      {},
      { filename: string; mimetype: string; $params: { requestId: string } } & MetaSession
    >,
  ) {
    const token = await this.getToken();
    const fileStream = ctx.params;
    const fileName = ctx?.meta?.filename ?? '';
    const mimeType = ctx?.meta?.mimetype ?? '';
    const requestId = ctx?.meta?.['$params']?.requestId ?? '';

    return this.uploadFile(token, fileStream, mimeType, fileName, requestId);
  }

  created() {
    const hasSecrets =
      process.env.SHARE_POINT_TENANT_ID &&
      process.env.SHARE_POINT_CLIENT_ID &&
      process.env.SHARE_POINT_CLIENT_SECRET &&
      process.env.SHARE_POINT_DRIVE_ID;

    if (process.env.NODE_ENV !== 'local' && !hasSecrets) {
      this.broker.fatal('SharePoint is not configured');
    }
  }

  @Action({
    rest: <RestSchema>{
      method: 'GET',
      path: '/downloadUrl/:itemId',
    },
  })
  async getDownloadUrlAction(
    ctx: Context<
      { itemId: string; certType: certType },
      { $params: { itemId: string; certType: certType } }
    >,
  ) {
    const itemId = ctx?.meta?.['$params']?.itemId ?? ctx.params?.itemId;
    const certType = ctx?.meta?.['$params']?.certType ?? ctx.params?.certType;
    return await this.getDownloadUrl(itemId, certType);
  }

  @Action({
    rest: <RestSchema>{
      method: 'GET',
      path: '/downloadDecisionUrl/:itemId',
    },
  })
  async getDecisionDownloadUrlAction(
    ctx: Context<
      { itemId: string; certType: certType },
      { $params: { itemId: string; certType: certType } }
    >,
  ) {
    const itemId = ctx?.meta?.['$params']?.itemId ?? ctx.params?.itemId;
    const certType = ctx?.meta?.['$params']?.certType ?? ctx.params?.certType;

    return await this.getDecisionDownloadUrl(itemId, certType);
  }

  @Action({
    rest: <RestSchema>{
      method: 'GET',
      path: '/downloadExportCertificateUrl/:certNo',
    },
  })
  async getExportCertificateDownloadUrlAction(
    ctx: Context<{ certNo: string }, { $params: { certNo: string } }>,
  ) {
    const certNo = ctx?.meta?.['$params']?.certNo ?? ctx.params?.certNo;
    return await this.getExportCertificateDownloadUrl(certNo);
  }
}
