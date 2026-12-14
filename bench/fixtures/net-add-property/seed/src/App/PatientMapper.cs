using App.Dtos;
using App.Models;

namespace App;

public static class PatientMapper
{
    public static PatientDto ToDto(Patient p) => new(p.Id, p.Name);
}
