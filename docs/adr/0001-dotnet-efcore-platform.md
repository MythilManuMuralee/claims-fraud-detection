# ADR-0001: Use .NET with Entity Framework Core

- **Status:** Accepted
- **Date:** 2026-12-01

## Context

The brief allows a .NET or Java backend, requires Entity Framework, and specifies SQL Server/SQL Express. Entity Framework is the .NET ORM; Java's usual ORM choices are different.

## Decision

Build the backend with ASP.NET Core/.NET and Entity Framework Core, using SQL Server Express for persistence.

## Consequences

- The backend, data access, and persistence use the technology combination required by the brief.
- Development requires a compatible .NET SDK and a local SQL Server Express instance.
- Choosing Java would require replacing or disregarding the brief's Entity Framework requirement.
