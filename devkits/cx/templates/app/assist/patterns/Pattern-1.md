# Pattern-1: Records and references

## Tests

When modules reference other records, test the whole chain in the generated module tests. A reference means the using record is deleted before its source record.

1. Create one record at every level of the chain.
2. Try deleting from the source side. Each delete must be refused with the using record label and count; verify the records did not change.
3. Delete from the using side toward the source. Each delete must succeed once no records use it.
4. Keep inactive and soft-deleted users in the count. In particular, a suspended user still blocks deletion of its source.
5. Verify a source delete never cascades into deleting its users.

For Location the order is Pincode → City → District → State → Country. Test Country, State, District, then City as blocked source-side deletes; then delete Pincode, City, District, State, and Country in that order. Add a test that a suspended City still blocks its District.
