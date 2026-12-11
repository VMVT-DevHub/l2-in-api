'use strict';
import { parse } from 'csv-parse';
import { camelCase } from 'lodash';
import moleculer, { Context } from 'moleculer';
import { Action, Service } from 'moleculer-decorators';
import fs from 'node:fs';
import DbConnection from '../mixins/database.mixin';
import { CommonFields, CommonPopulates, RestrictionType, Table } from '../types';
import { VISIBLE_TO_CREATOR_OR_ADMIN_SCOPE_EXPORT_DECISIONS } from '../utils/scopes';

const schema = process.env.EXPORT_DB_SCHEMA || 'export';
const table = 'sprendimai';

interface Fields extends CommonFields {
  id: number;
  certId: number;
  no: string;
  date: Date;
  issuePlace: string;
  senderName: string;
  senderAddress: string;
  senderRegNo: string;
  receiverName: string;
  receiverAddress: string;
  destinationCountry: string;
  loadingPlace: string;
  purpose: string;
  products: any;
  productsTxt: string;
  storageConditions: string;
  transport: string;
  transportNo: string;
  otherInfo: string;
  signerPosition: string;
  signerName: string;
  createdAt: Date;
  updatedAt: Date;
  createdUser: string;
  modifUser: string;
}

interface Populates extends CommonPopulates {}

export type ExportDecision<
  P extends keyof Populates = never,
  F extends keyof (Fields & Populates) = keyof Fields,
> = Table<Fields, Populates, P, F>;

@Service({
  name: 'decisions.export',
  mixins: [
    DbConnection({
      collection: table,
      schema: schema,
      createActions: {
        create: false,
        update: false,
        remove: false,
        createMany: false,
        removeAllEntities: false,
      },
      rest: null,
    }),
  ],
  settings: {
    fields: {
      id: {
        type: 'number',
        primaryKey: true,
        secure: true,
        columnName: 'id',
      },
      certId: {
        type: 'number',
        columnName: 'sprCertId',
      },
      no: {
        type: 'string',
        columnName: 'sprNr',
      },
      date: {
        type: 'date',
        columnName: 'sprData',
      },
      issuePlace: {
        type: 'string',
        columnName: 'sprIsdavimoVieta',
      },
      senderName: {
        type: 'string',
        columnName: 'sprSiuntPavad',
      },
      senderAddress: {
        type: 'string',
        columnName: 'sprSiuntAdresas',
      },
      senderRegNo: {
        type: 'string',
        columnName: 'sprSiuntRegNr',
      },
      receiverName: {
        type: 'string',
        columnName: 'sprGavPavad',
      },
      receiverAddress: {
        type: 'string',
        columnName: 'sprGavAdresas',
      },
      destinationCountry: {
        type: 'string',
        columnName: 'sprPaskirtiesSalis',
      },
      loadingPlace: {
        type: 'string',
        columnName: 'sprPakrovimoVieta',
      },
      purpose: {
        type: 'string',
        columnName: 'sprPaskirtis',
      },
      products: {
        type: 'array',
        columnName: 'sprProduktai',
      },
      productsTxt: {
        type: 'string',
        columnName: 'sprProduktaiTxt',
      },
      storageConditions: {
        type: 'string',
        columnName: 'sprLaikymoSalygos',
      },
      transport: {
        type: 'string',
        columnName: 'sprTransportas',
      },
      transportNo: {
        type: 'string',
        columnName: 'sprTransportoNr',
      },
      otherInfo: {
        type: 'string',
        columnName: 'sprKitaInfo',
      },
      signerPosition: {
        type: 'string',
        columnName: 'sprPasirasPareigos',
      },
      signerName: {
        type: 'string',
        columnName: 'sprPasirasVardas',
      },
      createdAt: {
        type: 'date',
        columnName: 'sprCreatedAt',
      },
      updatedAt: {
        type: 'date',
        columnName: 'sprUpdatedAt',
      },
      createdUser: {
        type: 'string',
        columnName: 'sprCreatedUser',
      },
      modifUser: {
        type: 'string',
        columnName: 'sprModifUser',
      },
    },
    scopes: {
      ...VISIBLE_TO_CREATOR_OR_ADMIN_SCOPE_EXPORT_DECISIONS.scopes,
    },
    defaultScopes: [...VISIBLE_TO_CREATOR_OR_ADMIN_SCOPE_EXPORT_DECISIONS.names],
  },
})
export default class extends moleculer.Service {
  @Action({
    auth: RestrictionType.PUBLIC,
    rest: 'GET /all',
  })
  async getAll(
    ctx: Context<{
      query?: object;
      page?: number;
      pageSize?: number;
      sort?: string[];
    }>,
  ) {
    const page = Number(ctx.params.page ?? 1) || 1;
    const pageSize = Number(ctx.params.pageSize ?? 10) || 10;

    const result: {
      rows: ExportDecision[];
      total: number;
      page: number;
      pageSize: number;
      totalPages: number;
    } = await ctx.call('decisions.export.list', {
      query: ctx.params.query || {},
      page,
      pageSize,
      sort: ctx.params.sort || ['-date', '-id'],
    });

    return {
      ...result,
      rows: result.rows.map((r) => ({
        id: r.id,
        no: r.no,
        date: r.date,
        issuePlace: r.issuePlace,
        senderName: r.senderName,
        receiverName: r.receiverName,
        destinationCountry: r.destinationCountry,
        purpose: r.purpose,
      })),
    };
  }

  @Action({
    auth: RestrictionType.PUBLIC,
    rest: 'GET /:id',
    params: {
      id: 'number|convert',
    },
  })
  async get(ctx: Context<{ id: number }>) {
    const r: ExportDecision = await this.findEntity(ctx, {
      query: {
        id: ctx.params.id,
      },
    });

    if (!r) return null;

    return {
      id: r.id,
      certId: r.certId,
      no: r.no,
      date: r.date,
      issuePlace: r.issuePlace,
      sender: {
        name: r.senderName,
        address: r.senderAddress,
        regNo: r.senderRegNo,
      },
      receiver: {
        name: r.receiverName,
        address: r.receiverAddress,
      },
      destinationCountry: r.destinationCountry,
      loadingPlace: r.loadingPlace,
      purpose: r.purpose,
      products: r.products,
      storageConditions: r.storageConditions,
      transport: r.transport,
      transportNo: r.transportNo,
      otherInfo: r.otherInfo,
      signer: {
        position: r.signerPosition,
        name: r.signerName,
      },
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    };
  }

  @Action()
  async seedDB() {
    if (process.env.NODE_ENV !== 'local') return;

    const path = `${__dirname}/../database/seed/export_sprendimai.csv`;
    if (!fs.existsSync(path)) return;

    const adapter = await this.getAdapter();
    const columnInfo = await adapter.client.withSchema(schema).table(table).columnInfo();
    const columnTypes: Record<string, string> = Object.fromEntries(
      Object.entries(columnInfo).map(([name, info]: [string, any]) => [camelCase(name), info.type]),
    );

    const rows: Record<string, any>[] = [];
    const parser = fs.createReadStream(path).pipe(parse({ columns: true }));

    for await (const record of parser) {
      const row: Record<string, any> = {};

      for (const [csvColumn, rawValue] of Object.entries(record as Record<string, string>)) {
        const column = camelCase(csvColumn);
        const type = columnTypes[column];
        if (!type) continue;

        let value: any = rawValue;
        if (value === 'NULL') value = null;
        else if (value === 'True') value = true;
        else if (value === 'False') value = false;
        else if (value === '' && !['text', 'character varying'].includes(type)) value = null;

        row[column] = value;
      }

      rows.push(row);
    }

    if (!rows.length) return;

    await adapter.client.batchInsert(`${schema}.${table}`, rows, 50);
    await adapter.client.raw(
      `SELECT setval(pg_get_serial_sequence('${schema}.${table}', 'id'), (SELECT MAX(id) FROM ${schema}.${table}))`,
    );

    this.logger.info(`Seeded ${rows.length} rows into ${schema}.${table}`);
  }
}
