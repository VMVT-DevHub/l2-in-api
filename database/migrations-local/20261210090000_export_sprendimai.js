const schema = 'export';

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.up = async function (knex) {
  await knex.schema.createSchemaIfNotExists(schema);

  await knex.schema.withSchema(schema).createTable('sprendimai', (table) => {
    table.increments('id').primary();

    table.integer('spr_cert_id').nullable();
    table.string('spr_nr').nullable();
    table.date('spr_data').nullable();
    table.string('spr_isdavimo_vieta').nullable();

    table.string('spr_siunt_pavad').nullable();
    table.text('spr_siunt_adresas').nullable();
    table.string('spr_siunt_reg_nr').nullable();

    table.string('spr_gav_pavad').nullable();
    table.text('spr_gav_adresas').nullable();

    table.string('spr_paskirties_salis').nullable();
    table.text('spr_pakrovimo_vieta').nullable();
    table.string('spr_paskirtis').nullable();

    table.jsonb('spr_produktai').nullable();
    table.text('spr_produktai_txt').nullable();
    table.text('spr_laikymo_salygos').nullable();

    table.string('spr_transportas').nullable();
    table.string('spr_transporto_nr').nullable();
    table.text('spr_kita_info').nullable();

    table.string('spr_pasiras_pareigos').nullable();
    table.string('spr_pasiras_vardas').nullable();

    table.timestamp('spr_created_at').defaultTo(knex.fn.now());
    table.timestamp('spr_updated_at').defaultTo(knex.fn.now());
    table.string('spr_created_user').nullable();
    table.string('spr_modif_user').nullable();
  });
};

/**
 * @param { import("knex").Knex } knex
 * @returns { Promise<void> }
 */
exports.down = async function (knex) {
  await knex.schema.withSchema(schema).dropTable('sprendimai');
};
