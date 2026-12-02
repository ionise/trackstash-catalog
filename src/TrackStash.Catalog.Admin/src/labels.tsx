import {
  Create, Datagrid, Edit, EditButton,
  FunctionField, List, Pagination, required, SelectInput, Show, ShowButton, SimpleForm,
  TextField, TextInput, Toolbar, SaveButton,
} from 'react-admin'
import { LabelProfileFields } from './LabelProfile'
import { LabelDetail } from './LabelDetail'

const nameValidators = [required(), (value: string) => value?.trim() ? undefined : 'A nonblank name is required.']
const filters = [<TextInput key="q" source="q" label="Search names and aliases" alwaysOn />,
  <SelectInput key="media" source="media" label="Media coverage" alwaysOn choices={[
    { id: 'none', name: 'No recordings linked' }, { id: 'partial', name: 'Some recordings linked' },
    { id: 'complete', name: 'All recordings linked' }, { id: 'no-tracks', name: 'No catalog recordings' },
  ]} />,
  <SelectInput key="sonovault" source="sonovault" label="SonoVault identity" alwaysOn choices={[
    { id: 'unlinked', name: 'Not linked to SonoVault' }, { id: 'linked', name: 'Linked to SonoVault' },
  ]} />]
const LabelPagination = () => <Pagination rowsPerPageOptions={[10, 25, 50, 100]} />
const LabelToolbar = () => <Toolbar><SaveButton /></Toolbar>

export function LabelList() {
  return (
    <List filters={filters} sort={{ field: 'name', order: 'ASC' }} perPage={25} pagination={<LabelPagination />} exporter={false}>
      <Datagrid rowClick="show" bulkActionButtons={false}>
        <TextField source="name" />
        <TextField source="sortName" />
        <FunctionField label="Linked recordings (sort by missing)" sortBy="missing" render={(record: { recordingCount?: number; coveredRecordingCount?: number }) =>
          record.recordingCount ? `${record.coveredRecordingCount ?? 0} / ${record.recordingCount}` : 'No recordings'} />
        <TextField source="id" label="Catalog ID" />
        <ShowButton />
        <EditButton />
      </Datagrid>
    </List>
  )
}

export function LabelShow() {
  return (
    <Show actions={false} sx={{ minWidth: 0, '& .RaShow-main, & .RaShow-card': { minWidth: 0 } }}>
      <LabelDetail />
    </Show>
  )
}

export function LabelCreate() {
  return (
    <Create redirect="show">
      <SimpleForm toolbar={<LabelToolbar />}>
        <TextInput source="name" validate={nameValidators} fullWidth />
        <TextInput source="sortName" fullWidth />
      </SimpleForm>
    </Create>
  )
}

export function LabelEdit() {
  return (
    <Edit mutationMode="pessimistic" redirect="show" queryOptions={{ refetchOnWindowFocus: false }}>
      <SimpleForm toolbar={<LabelToolbar />}>
        <TextField source="id" label="Catalog ID" />
        <TextInput source="name" validate={nameValidators} fullWidth />
        <TextInput source="sortName" fullWidth />
        <LabelProfileFields />
      </SimpleForm>
    </Edit>
  )
}
